import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:image_cropper/image_cropper.dart';
import 'package:image_picker/image_picker.dart';

import '../../core/api_client.dart';
import '../../core/features.dart';
import '../../core/qty.dart';
import '../../core/theme.dart';
import '../../core/widgets/app_select.dart';
import '../../core/widgets/barcode_scanner_page.dart';
import '../auth/permissions.dart';
import '../manage/manage_repository.dart';
import '../manage/plan_provider.dart';
import '../sync/sync_engine.dart';
import 'products_repository.dart';
import 'products_screen.dart' show openManageVariants;

/// Sentinel value for the inline "+ New category" option.
const _kNewCategory = -999;

class ProductFormScreen extends ConsumerStatefulWidget {
  final Product? product; // null = create
  const ProductFormScreen({super.key, this.product});

  @override
  ConsumerState<ProductFormScreen> createState() => _ProductFormScreenState();
}

class _ProductFormScreenState extends ConsumerState<ProductFormScreen> {
  /// Editing an existing product while the owner has switched off price changes for this role.
  bool get _pricesLocked => widget.product != null && !ref.read(capsProvider).canEditPrices;

  late final _name = TextEditingController(text: widget.product?.name ?? '');
  late final _price = TextEditingController(text: widget.product?.price.toStringAsFixed(0) ?? '');
  late final _cost = TextEditingController(text: widget.product?.cost?.toStringAsFixed(0) ?? '');
  late final _sku = TextEditingController(text: widget.product?.sku ?? '');
  late final _barcode = TextEditingController(text: widget.product?.barcode ?? '');
  late final _stock = TextEditingController();
  late final _unit = TextEditingController(text: widget.product?.unit ?? 'piece');
  late final _minStock = TextEditingController(
      text: widget.product == null ? '' : parseQty(widget.product!.minStock).toString());
  late bool _trackStock = widget.product?.trackInventory ?? true;
  /// Expiry date as 'yyyy-MM-dd', or null for none.
  late String? _expiry = (widget.product?.expiryDate == null || widget.product!.expiryDate!.length < 10)
      ? null
      : widget.product!.expiryDate!.substring(0, 10);
  final List<_UnitDraft> _units = [];
  bool _withVariants = false;
  final List<_VariantDraft> _variantRows = [_VariantDraft(name: 'Size')];
  final List<int> _removedUnitIds = [];
  late int? _categoryId = widget.product?.categoryId;
  XFile? _pickedImage; // newly chosen photo, uploaded on save
  bool _saving = false;
  String? _error;

  bool get _isEdit => widget.product != null;

  @override
  void initState() {
    super.initState();
    if (_isEdit) _loadUnits();
  }

  Future<void> _loadUnits() async {
    try {
      final list = await fetchProductUnits(ref, widget.product!.id);
      if (!mounted) return;
      setState(() => _units.addAll(list.map(_UnitDraft.fromInfo)));
    } catch (_) {/* offline: the section just starts empty */}
  }

  @override
  void dispose() {
    for (final c in [_name, _price, _cost, _sku, _barcode, _stock, _unit, _minStock]) {
      c.dispose();
    }
    for (final u in _units) {
      u.dispose();
    }
    super.dispose();
  }

  /// Prompt for a new category, create it, then select it.
  Future<void> _createCategoryInline() async {
    final ctrl = TextEditingController();
    final name = await showDialog<String>(
      context: context,
      builder: (_) => AlertDialog(
        title: const Text('New category'),
        content: TextField(
          controller: ctrl,
          autofocus: true,
          textCapitalization: TextCapitalization.words,
          decoration: const InputDecoration(labelText: 'Category name', border: OutlineInputBorder()),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(context, ctrl.text.trim()), child: const Text('Add')),
        ],
      ),
    );
    if (name == null || name.isEmpty) return;
    try {
      final id = await createCategory(ref, name: name);
      ref.invalidate(categoriesProvider);
      if (mounted) setState(() => _categoryId = id);
    } catch (e) {
      if (mounted) setState(() => _error = apiError(e));
    }
  }

  Future<void> _pickImage() async {
    final source = await showModalBottomSheet<ImageSource>(
      context: context,
      showDragHandle: true,
      builder: (_) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(
              leading: const Icon(Icons.photo_camera_outlined),
              title: const Text('Take a photo'),
              onTap: () => Navigator.pop(context, ImageSource.camera),
            ),
            ListTile(
              leading: const Icon(Icons.photo_library_outlined),
              title: const Text('Choose from gallery'),
              onTap: () => Navigator.pop(context, ImageSource.gallery),
            ),
          ],
        ),
      ),
    );
    if (source == null) return;
    final picked = await ImagePicker().pickImage(
      source: source,
      maxWidth: 1600,
      imageQuality: 90,
    );
    if (picked == null) return;

    // Crop / rotate / square-up the photo for clean product thumbnails.
    final cropped = await ImageCropper().cropImage(
      sourcePath: picked.path,
      aspectRatio: const CropAspectRatio(ratioX: 1, ratioY: 1),
      compressFormat: ImageCompressFormat.jpg,
      compressQuality: 85,
      uiSettings: [
        AndroidUiSettings(
          toolbarTitle: 'Edit photo',
          toolbarColor: AppColors.brand,
          toolbarWidgetColor: Colors.white,
          activeControlsWidgetColor: AppColors.brand,
          lockAspectRatio: false,
          hideBottomControls: false,
        ),
        IOSUiSettings(title: 'Edit photo', aspectRatioLockEnabled: false),
      ],
    );
    final finalPath = cropped?.path ?? picked.path;
    if (mounted) setState(() => _pickedImage = XFile(finalPath));
  }

  Future<void> _save() async {
    final name = _name.text.trim();
    final price = num.tryParse(_price.text.trim());
    if (name.isEmpty) {
      setState(() => _error = 'Enter a product name');
      return;
    }
    if (price == null || price <= 0) {
      setState(() => _error = 'Enter a valid price');
      return;
    }
    for (final u in _units) {
      final f = double.tryParse(u.factor.text.trim());
      if (u.name.text.trim().isEmpty || f == null || f <= 1) {
        setState(() => _error = 'Each extra unit needs a name and how many ${_unit.text.trim().isEmpty ? 'pieces' : _unit.text.trim()} it holds (more than 1)');
        return;
      }
    }
    final variantAttrs = <Map<String, dynamic>>[];
    if (!_isEdit && _withVariants) {
      for (final r in _variantRows) {
        final n = r.name.text.trim();
        final vals = r.values.text.split(',').map((e) => e.trim()).where((e) => e.isNotEmpty).toList();
        if (n.isNotEmpty && vals.isNotEmpty) variantAttrs.add({'name': n, 'values': vals});
      }
      if (variantAttrs.isEmpty) {
        setState(() => _error = 'Type the options (for example S, M, L) or switch variants off');
        return;
      }
    }
    setState(() { _saving = true; _error = null; });

    final data = <String, dynamic>{
      'name': name,
      'price': price,
      if (_unit.text.trim().isNotEmpty) 'unit': _unit.text.trim(),
      'track_inventory': _trackStock,
      if (_minStock.text.trim().isNotEmpty) 'min_stock': double.tryParse(_minStock.text.trim()) ?? 0,
      if (_cost.text.trim().isNotEmpty) 'cost': num.tryParse(_cost.text.trim()),
      'category_id': _categoryId,
      if (_sku.text.trim().isNotEmpty) 'sku': _sku.text.trim(),
      if (_barcode.text.trim().isNotEmpty) 'barcode': _barcode.text.trim(),
      if (_expiry != null || _isEdit) 'expiry_date': _expiry,
      if (!_isEdit && _stock.text.trim().isNotEmpty) 'initial_stock': double.tryParse(_stock.text.trim()) ?? 0,
    };

    final navigator = Navigator.of(context);
    final messenger = ScaffoldMessenger.of(context);
    try {
      final id = await saveProduct(ref, id: widget.product?.id, data: data);
      try {
        await _saveUnits(id);
      } catch (e) {
        messenger.showSnackBar(SnackBar(content: Text('Product saved, but its units were not: ${apiError(e)}')));
      }
      if (variantAttrs.isNotEmpty) {
        try {
          await generateVariants(ref, productId: id, attributes: variantAttrs);
        } catch (e) {
          messenger.showSnackBar(SnackBar(content: Text('Product saved, but its options were not: ${apiError(e)}')));
        }
      }
      // Upload the photo (if any) once we have a product id.
      if (_pickedImage != null) {
        try {
          await uploadProductImage(ref, id, _pickedImage!.path);
        } catch (_) {
          // Don't fail the whole save on an image hiccup.
          messenger.showSnackBar(const SnackBar(content: Text('Product saved, but the photo upload failed')));
        }
      }
      ref.invalidate(productsProvider);
      ref.read(syncControllerProvider.notifier).syncNow(); // refresh local cache
      navigator.pop(true);
      messenger.showSnackBar(SnackBar(content: Text(_isEdit ? 'Product updated' : 'Product added')));
    } catch (e) {
      if (mounted) setState(() { _saving = false; _error = apiError(e); });
    }
  }

  Future<void> _saveUnits(int productId) async {
    for (final id in _removedUnitIds) {
      await deleteProductUnit(ref, productId, id);
    }
    for (final u in _units) {
      final name = u.name.text.trim();
      final factor = double.parse(u.factor.text.trim());
      final price = double.tryParse(u.price.text.trim());
      if (u.id == null) {
        await createProductUnit(ref, productId, name: name, factor: factor, price: price);
      } else {
        await updateProductUnit(ref, productId, u.id!, name: name, factor: factor, price: price);
      }
    }
  }

  Future<void> _confirmDelete() async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (_) => AlertDialog(
        title: const Text('Delete product?'),
        content: Text('Remove "${widget.product!.name}"? This cannot be undone.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Cancel')),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: Theme.of(context).colorScheme.error),
            onPressed: () => Navigator.pop(context, true),
            child: const Text('Delete'),
          ),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    setState(() { _saving = true; _error = null; });
    final navigator = Navigator.of(context);
    final messenger = ScaffoldMessenger.of(context);
    try {
      await deleteProduct(ref, widget.product!.id);
      ref.invalidate(productsProvider);
      ref.read(syncControllerProvider.notifier).syncNow();
      navigator.pop(true);
      messenger.showSnackBar(const SnackBar(content: Text('Product deleted')));
    } catch (e) {
      if (mounted) setState(() { _saving = false; _error = apiError(e); });
    }
  }

  @override
  Widget build(BuildContext context) {
    final categories = ref.watch(categoriesProvider).valueOrNull ?? const [];
    final canImage = planAllows(ref, Feat.productImages);
    return Scaffold(
      appBar: AppBar(title: Text(_isEdit ? 'Edit product' : 'Add product')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (canImage) ...[
            _PhotoPicker(
              picked: _pickedImage,
              existingUrl: widget.product?.imageUrl,
              onTap: _pickImage,
            ),
            const SizedBox(height: 16),
          ],
          _field(_name, 'Product name'),
          _field(_price, 'Selling price', number: true, prefix: 'KES ', readOnly: _pricesLocked),
          _field(_cost, 'Capital price (cost)', number: true, prefix: 'KES ', readOnly: _pricesLocked),
          if (_pricesLocked)
            const Padding(
              padding: EdgeInsets.only(bottom: 12),
              child: Text('Changing prices is turned off for your role.', style: TextStyle(color: Colors.grey, fontSize: 12)),
            ),
          AppSelect<int>(
            label: 'Category',
            hint: 'Choose category',
            value: _categoryId,
            searchable: categories.length > 8,
            options: [
              const SelectOption('No category', null),
              ...categories.map((c) => SelectOption(c.name, c.id)),
              const SelectOption('New category', _kNewCategory,
                  leading: Icon(Icons.add, color: AppColors.brand)),
            ],
            onChanged: (v) {
              if (v == _kNewCategory) {
                _createCategoryInline();
              } else {
                setState(() => _categoryId = v);
              }
            },
          ),
          const SizedBox(height: 12),
          _field(_sku, 'SKU (optional)'),
          _field(_barcode, 'Barcode (optional)', scan: true),
          if (!_isEdit) _field(_stock, 'Initial stock (optional)', number: true),
          _sectionTitle('How it is sold'),
          _field(_unit, 'Sold by (piece, kg, litre, bottle…)'),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('Keep track of stock'),
            subtitle: const Text('Turn off for services or things you never run out of'),
            value: _trackStock,
            onChanged: (v) => setState(() => _trackStock = v),
          ),
          if (_trackStock) _field(_minStock, 'Warn me when stock is at or below', number: true),
          ListTile(
            contentPadding: EdgeInsets.zero,
            leading: const Icon(Icons.event_busy_outlined),
            title: Text(_expiry == null ? 'Expiry date (optional)' : 'Expires: $_expiry'),
            subtitle: const Text('Food, medicine, cosmetics. The till warns you and stops selling it after this date.'),
            trailing: _expiry == null
                ? null
                : IconButton(icon: const Icon(Icons.close), onPressed: () => setState(() => _expiry = null)),
            onTap: () async {
              final now = DateTime.now();
              final picked = await showDatePicker(
                context: context,
                initialDate: _expiry == null ? now : (DateTime.tryParse(_expiry!) ?? now),
                firstDate: DateTime(now.year - 1),
                lastDate: DateTime(now.year + 10),
              );
              if (picked != null) {
                String two(int n) => n.toString().padLeft(2, '0');
                setState(() => _expiry = '${picked.year}-${two(picked.month)}-${two(picked.day)}');
              }
            },
          ),
          _sectionTitle('Other ways to sell it'),
          Text(
            'For example a crate of 24 bottles, or a dozen. Stock stays in '
            '${_unit.text.trim().isEmpty ? 'one unit' : _unit.text.trim()}; the cashier picks which one at checkout.',
            style: TextStyle(color: Colors.grey.shade600, fontSize: 13),
          ),
          const SizedBox(height: 8),
          for (var i = 0; i < _units.length; i++)
            _UnitEditor(
              draft: _units[i],
              baseUnit: _unit.text.trim().isEmpty ? 'piece' : _unit.text.trim(),
              basePrice: num.tryParse(_price.text.trim()),
              onRemove: () => setState(() {
                final u = _units.removeAt(i);
                if (u.id != null) _removedUnitIds.add(u.id!);
                u.dispose();
              }),
              onChanged: () => setState(() {}),
            ),
          Align(
            alignment: Alignment.centerLeft,
            child: TextButton.icon(
              icon: const Icon(Icons.add),
              label: const Text('Add a unit (crate, dozen…)'),
              onPressed: () => setState(() => _units.add(_UnitDraft())),
            ),
          ),
          _sectionTitle('Variants'),
          if (_isEdit)
            ListTile(
              contentPadding: EdgeInsets.zero,
              leading: const Icon(Icons.style_outlined),
              title: Text(widget.product!.hasVariants ? 'Manage variants' : 'Set up variants'),
              subtitle: const Text('Size, colour and other options, each with its own stock and price'),
              trailing: const Icon(Icons.chevron_right),
              onTap: () {
                final navigator = Navigator.of(context);
                final product = widget.product!;
                navigator.pop();
                openManageVariants(navigator.context, product);
              },
            )
          else ...[
            SwitchListTile(
              contentPadding: EdgeInsets.zero,
              title: const Text('Comes in sizes, colours or other options'),
              subtitle: const Text('You add stock for each option after saving'),
              value: _withVariants,
              onChanged: (v) => setState(() => _withVariants = v),
            ),
            if (_withVariants) ...[
              for (var i = 0; i < _variantRows.length; i++)
                Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: Row(
                    children: [
                      SizedBox(
                        width: 110,
                        child: TextField(
                          controller: _variantRows[i].name,
                          decoration: const InputDecoration(labelText: 'Option', hintText: 'Size', isDense: true, border: OutlineInputBorder()),
                        ),
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: TextField(
                          controller: _variantRows[i].values,
                          decoration: const InputDecoration(labelText: 'Values, separated by commas', hintText: 'S, M, L, XL', isDense: true, border: OutlineInputBorder()),
                        ),
                      ),
                      if (_variantRows.length > 1)
                        IconButton(
                          icon: const Icon(Icons.close),
                          onPressed: () => setState(() => _variantRows.removeAt(i)),
                        ),
                    ],
                  ),
                ),
              Align(
                alignment: Alignment.centerLeft,
                child: TextButton.icon(
                  icon: const Icon(Icons.add),
                  label: const Text('Add another option (Colour…)'),
                  onPressed: () => setState(() => _variantRows.add(_VariantDraft())),
                ),
              ),
            ],
          ],
          if (_error != null) ...[
            const SizedBox(height: 8),
            Text(_error!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
          ],
          const SizedBox(height: 16),
          FilledButton(
            style: FilledButton.styleFrom(padding: const EdgeInsets.symmetric(vertical: 16)),
            onPressed: _saving ? null : _save,
            child: _saving
                ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
                : Text(_isEdit ? 'Save changes' : 'Add product'),
          ),
          if (_isEdit) ...[
            const SizedBox(height: 8),
            TextButton.icon(
              icon: Icon(Icons.delete_outline, color: Theme.of(context).colorScheme.error),
              label: Text('Delete product', style: TextStyle(color: Theme.of(context).colorScheme.error)),
              onPressed: _saving ? null : _confirmDelete,
            ),
          ],
        ],
      ),
    );
  }

  Widget _sectionTitle(String t) => Padding(
        padding: const EdgeInsets.only(top: 16, bottom: 8),
        child: Text(t, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700)),
      );

  Widget _field(TextEditingController c, String label,
      {bool number = false, String? prefix, bool scan = false, bool readOnly = false}) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: TextField(
        controller: c,
        readOnly: readOnly,
        keyboardType: number ? const TextInputType.numberWithOptions(decimal: true) : TextInputType.text,
        inputFormatters: number ? [FilteringTextInputFormatter.allow(RegExp(r'[0-9.]'))] : null,
        decoration: InputDecoration(
          labelText: label,
          border: const OutlineInputBorder(),
          isDense: true,
          prefixText: prefix,
          suffixIcon: scan
              ? IconButton(
                  icon: const Icon(Icons.qr_code_scanner),
                  onPressed: () async {
                    final code = await scanBarcode(context);
                    if (code != null) setState(() => c.text = code);
                  },
                )
              : null,
        ),
      ),
    );
  }
}

class _PhotoPicker extends StatelessWidget {
  final XFile? picked;
  final String? existingUrl;
  final VoidCallback onTap;
  const _PhotoPicker({required this.picked, required this.existingUrl, required this.onTap});

  @override
  Widget build(BuildContext context) {
    Widget content;
    if (picked != null) {
      content = Image.file(File(picked!.path), fit: BoxFit.cover);
    } else if (existingUrl != null && existingUrl!.startsWith('http')) {
      content = Image.network(existingUrl!, fit: BoxFit.cover,
          errorBuilder: (_, __, ___) => _placeholder());
    } else {
      content = _placeholder();
    }
    return Center(
      child: GestureDetector(
        onTap: onTap,
        child: Column(
          children: [
            Container(
              width: 120,
              height: 120,
              clipBehavior: Clip.antiAlias,
              decoration: BoxDecoration(
                color: Colors.grey.shade100,
                borderRadius: BorderRadius.circular(16),
                border: Border.all(color: Colors.black.withValues(alpha: 0.08)),
              ),
              child: content,
            ),
            const SizedBox(height: 8),
            Text(
              picked != null || (existingUrl != null && existingUrl!.isNotEmpty)
                  ? 'Change photo'
                  : 'Add photo',
              style: const TextStyle(color: AppColors.brand, fontWeight: FontWeight.w600),
            ),
          ],
        ),
      ),
    );
  }

  Widget _placeholder() => Icon(Icons.add_a_photo_outlined, color: Colors.grey.shade400, size: 36);
}

class _VariantDraft {
  final TextEditingController name;
  final TextEditingController values;
  _VariantDraft({String name = ''})
      : name = TextEditingController(text: name),
        values = TextEditingController();
}

class _UnitDraft {
  final int? id;
  final TextEditingController name;
  final TextEditingController factor;
  final TextEditingController price;
  _UnitDraft({this.id, String name = '', String factor = '', String price = ''})
      : name = TextEditingController(text: name),
        factor = TextEditingController(text: factor),
        price = TextEditingController(text: price);

  factory _UnitDraft.fromInfo(ProductUnitInfo u) => _UnitDraft(
        id: u.id,
        name: u.name,
        factor: parseQty(u.factor).toString(),
        price: u.price == null ? '' : u.price!.toStringAsFixed(0),
      );

  void dispose() {
    name.dispose();
    factor.dispose();
    price.dispose();
  }
}

class _UnitEditor extends StatelessWidget {
  final _UnitDraft draft;
  final String baseUnit;
  final num? basePrice;
  final VoidCallback onRemove;
  final VoidCallback onChanged;
  const _UnitEditor({
    required this.draft,
    required this.baseUnit,
    required this.basePrice,
    required this.onRemove,
    required this.onChanged,
  });

  @override
  Widget build(BuildContext context) {
    final f = double.tryParse(draft.factor.text.trim());
    final auto = (basePrice != null && f != null) ? 'Auto: KES ${(basePrice! * f).toStringAsFixed(0)}' : 'Optional';
    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        border: Border.all(color: Colors.grey.shade300),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Column(
        children: [
          Row(
            children: [
              Expanded(
                child: TextField(
                  controller: draft.name,
                  textCapitalization: TextCapitalization.words,
                  decoration: const InputDecoration(labelText: 'Unit name (e.g. Crate)', border: OutlineInputBorder(), isDense: true),
                ),
              ),
              IconButton(
                tooltip: 'Remove',
                icon: const Icon(Icons.delete_outline),
                onPressed: onRemove,
              ),
            ],
          ),
          const SizedBox(height: 10),
          Row(
            children: [
              Expanded(
                child: TextField(
                  controller: draft.factor,
                  onChanged: (_) => onChanged(),
                  keyboardType: const TextInputType.numberWithOptions(decimal: true),
                  inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[0-9.]'))],
                  decoration: InputDecoration(labelText: 'Holds how many $baseUnit', border: const OutlineInputBorder(), isDense: true),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: TextField(
                  controller: draft.price,
                  keyboardType: const TextInputType.numberWithOptions(decimal: true),
                  inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[0-9.]'))],
                  decoration: InputDecoration(
                    labelText: 'Price',
                    helperText: auto,
                    prefixText: 'KES ',
                    border: const OutlineInputBorder(),
                    isDense: true,
                  ),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
