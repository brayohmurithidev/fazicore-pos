import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/api_client.dart';
import '../manage/manage_repository.dart';
import 'stock_transfers_repository.dart';
import '../../core/qty.dart';
import '../../core/providers.dart';
import '../auth/auth_controller.dart';

const _statuses = ['All', 'initiated', 'in_transit', 'confirmed', 'cancelled'];
const _statusLabels = {
  'initiated': 'Initiated',
  'in_transit': 'In Transit',
  'confirmed': 'Confirmed',
  'cancelled': 'Cancelled',
};

Color _statusColor(String status) {
  return switch (status) {
    'initiated' => Colors.orange,
    'in_transit' => Colors.blue,
    'confirmed' => Colors.green,
    'cancelled' => Colors.red,
    _ => Colors.grey,
  };
}

class StockTransfersScreen extends ConsumerStatefulWidget {
  const StockTransfersScreen({super.key});

  @override
  ConsumerState<StockTransfersScreen> createState() => _StockTransfersScreenState();
}

class _StockTransfersScreenState extends ConsumerState<StockTransfersScreen> {
  String _filter = 'All';

  @override
  Widget build(BuildContext context) {
    final async = ref.watch(stockTransfersProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Stock Transfers')),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () => _openInitiateSheet(context),
        icon: const Icon(Icons.swap_horiz),
        label: const Text('Transfer'),
      ),
      body: Column(
        children: [
          SizedBox(
            height: 48,
            child: ListView.separated(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
              itemCount: _statuses.length,
              separatorBuilder: (_, __) => const SizedBox(width: 8),
              itemBuilder: (_, i) {
                final s = _statuses[i];
                final label = s == 'All' ? 'All' : (_statusLabels[s] ?? s);
                final selected = _filter == s;
                return FilterChip(
                  label: Text(label),
                  selected: selected,
                  onSelected: (_) => setState(() => _filter = s),
                );
              },
            ),
          ),
          Expanded(
            child: RefreshIndicator(
              onRefresh: () async => ref.refresh(stockTransfersProvider.future),
              child: async.when(
                loading: () => const Center(child: CircularProgressIndicator()),
                error: (e, _) => ListView(
                  children: [
                    const SizedBox(height: 120),
                    Center(child: Text(apiError(e), textAlign: TextAlign.center)),
                    const SizedBox(height: 12),
                    Center(
                      child: FilledButton(
                        onPressed: () => ref.refresh(stockTransfersProvider),
                        child: const Text('Retry'),
                      ),
                    ),
                  ],
                ),
                data: (transfers) {
                  final filtered = _filter == 'All'
                      ? transfers
                      : transfers.where((t) => t.status == _filter).toList();
                  if (filtered.isEmpty) {
                    return ListView(
                      children: const [
                        SizedBox(height: 120),
                        Center(
                          child: Column(
                            children: [
                              Icon(Icons.swap_horiz, size: 48, color: Colors.grey),
                              SizedBox(height: 8),
                              Text('No stock transfers', style: TextStyle(color: Colors.grey)),
                            ],
                          ),
                        ),
                      ],
                    );
                  }
                  return ListView.separated(
                    padding: const EdgeInsets.fromLTRB(16, 8, 16, 96),
                    itemCount: filtered.length,
                    separatorBuilder: (_, __) => const SizedBox(height: 8),
                    itemBuilder: (_, i) {
                      final t = filtered[i];
                      return Card(
                        margin: EdgeInsets.zero,
                        child: ListTile(
                          onTap: () => context.push('/stock-transfers/${t.id}'),
                          title: Text(t.productName ?? 'Product #${t.productId}',
                              maxLines: 1, overflow: TextOverflow.ellipsis),
                          subtitle: Text(
                            '${t.fromBranchName ?? "Branch ${t.fromBranchId}"} → ${t.toBranchName ?? "Branch ${t.toBranchId}"}',
                          ),
                          trailing: Column(
                            crossAxisAlignment: CrossAxisAlignment.end,
                            mainAxisAlignment: MainAxisAlignment.center,
                            children: [
                              Text('Qty ${fmtQty(t.quantity)}',
                                  style: const TextStyle(fontWeight: FontWeight.w600)),
                              const SizedBox(height: 4),
                              Container(
                                padding:
                                    const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                                decoration: BoxDecoration(
                                  color: _statusColor(t.status).withValues(alpha: 0.15),
                                  borderRadius: BorderRadius.circular(12),
                                ),
                                child: Text(
                                  _statusLabels[t.status] ?? t.status,
                                  style: TextStyle(
                                    fontSize: 11,
                                    color: _statusColor(t.status),
                                    fontWeight: FontWeight.w600,
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ),
                      );
                    },
                  );
                },
              ),
            ),
          ),
        ],
      ),
    );
  }

  void _openInitiateSheet(BuildContext context) {
    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (_) => _InitiateTransferSheet(ref: ref),
    );
  }
}


/// One product (or one variant) that a branch holds, as the transfer form lists it.
class _Held {
  final int id;
  final String name;
  final String unit;
  final double qty;
  const _Held(this.id, this.name, this.unit, this.qty);
}

class _InitiateTransferSheet extends StatefulWidget {
  final WidgetRef ref;
  const _InitiateTransferSheet({required this.ref});

  @override
  State<_InitiateTransferSheet> createState() => _InitiateTransferSheetState();
}

class _InitiateTransferSheetState extends State<_InitiateTransferSheet> {
  final _formKey = GlobalKey<FormState>();
  final _qtyCtrl = TextEditingController();
  final _notesCtrl = TextEditingController();
  int? _fromBranchId;
  int? _toBranchId;
  _Held? _product;
  List<_Held>? _held; // what the source branch holds; null while loading
  bool _loading = false;
  // Shown inside the sheet: a snackbar would sit behind it and never be seen.
  String? _error;

  @override
  void initState() {
    super.initState();
    // Branch staff can only send from their own branch.
    final own = widget.ref.read(authControllerProvider).user;
    if (own != null && !own.isAdmin && own.branchId != null) {
      _fromBranchId = own.branchId;
      _loadHeld();
    }
  }

  @override
  void dispose() {
    _qtyCtrl.dispose();
    _notesCtrl.dispose();
    super.dispose();
  }

  /// Only products the source branch really holds, like the desktop form.
  Future<void> _loadHeld() async {
    final from = _fromBranchId;
    if (from == null) return;
    setState(() { _held = null; _product = null; });
    try {
      final res = await widget.ref.read(apiClientProvider).dio.get(
        '/products/',
        queryParameters: {'branch_id': from, 'limit': 200},
      );
      final list = <_Held>[];
      for (final e in (res.data as List).cast<Map<String, dynamic>>()) {
        // A product with variants holds no stock itself: its variants are listed instead.
        if (((e['variant_count'] as num?) ?? 0) > 0 && e['parent_product_id'] == null) continue;
        final qty = parseQty(e['stock_quantity']);
        if (qty <= 0) continue;
        list.add(_Held(e['id'] as int, (e['name'] ?? '').toString(), (e['unit'] ?? '').toString(), qty));
      }
      list.sort((a, b) => a.name.toLowerCase().compareTo(b.name.toLowerCase()));
      if (mounted && _fromBranchId == from) setState(() => _held = list);
    } catch (e) {
      if (mounted) setState(() { _held = const []; _error = apiError(e); });
    }
  }

  Future<void> _pickProduct() async {
    final held = _held;
    if (held == null) return;
    final picked = await showModalBottomSheet<_Held>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (_) => _ProductSearchSheet(items: held),
    );
    if (picked != null) setState(() { _product = picked; _error = null; });
  }

  Future<void> _submit() async {
    if (!_formKey.currentState!.validate()) return;
    if (_fromBranchId == null || _toBranchId == null) {
      setState(() => _error = 'Select both branches');
      return;
    }
    if (_fromBranchId == _toBranchId) {
      setState(() => _error = 'Source and destination must differ');
      return;
    }
    final product = _product;
    if (product == null) {
      setState(() => _error = 'Select a product');
      return;
    }
    setState(() { _loading = true; _error = null; });
    try {
      await initiateTransfer(
        widget.ref,
        productId: product.id,
        fromBranchId: _fromBranchId!,
        toBranchId: _toBranchId!,
        quantity: double.parse(_qtyCtrl.text),
        notes: _notesCtrl.text.trim(),
      );
      widget.ref.invalidate(stockTransfersProvider);
      if (mounted) Navigator.pop(context);
    } catch (e) {
      if (mounted) setState(() => _error = apiError(e));
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final branches = widget.ref.watch(branchesProvider).valueOrNull ?? [];
    final own = widget.ref.read(authControllerProvider).user;
    final fromLocked = own != null && !own.isAdmin && own.branchId != null;
    final product = _product;

    return Padding(
      padding: EdgeInsets.only(
        left: 16,
        right: 16,
        top: 16,
        bottom: MediaQuery.of(context).viewInsets.bottom + 24,
      ),
      child: SingleChildScrollView(
        child: Form(
          key: _formKey,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text('Transfer Stock', style: Theme.of(context).textTheme.titleLarge),
              const SizedBox(height: 16),
              DropdownButtonFormField<int>(
                key: ValueKey('from-$_fromBranchId'),
                initialValue: _fromBranchId,
                decoration: const InputDecoration(labelText: 'From branch *'),
                items: branches
                    .map((b) => DropdownMenuItem(value: b.id, child: Text(b.name)))
                    .toList(),
                onChanged: fromLocked
                    ? null
                    : (v) {
                        setState(() {
                          _fromBranchId = v;
                          if (_toBranchId == v) _toBranchId = null; // can't send to itself
                          _error = null;
                        });
                        _loadHeld();
                      },
                validator: (v) => v == null ? 'Select source branch' : null,
              ),
              const SizedBox(height: 12),
              DropdownButtonFormField<int>(
                key: ValueKey('to-$_fromBranchId-$_toBranchId'),
                initialValue: _toBranchId,
                decoration: const InputDecoration(labelText: 'To branch *'),
                // The branch it comes from is not offered, so a transfer to itself can't be tried.
                items: branches
                    .where((b) => b.id != _fromBranchId)
                    .map((b) => DropdownMenuItem(value: b.id, child: Text(b.name)))
                    .toList(),
                onChanged: (v) => setState(() { _toBranchId = v; _error = null; }),
                validator: (v) => v == null ? 'Select destination branch' : null,
              ),
              const SizedBox(height: 12),
              InkWell(
                onTap: _fromBranchId == null ? null : _pickProduct,
                child: InputDecorator(
                  decoration: InputDecoration(
                    labelText: 'Product *',
                    suffixIcon: _fromBranchId != null && _held == null
                        ? const Padding(
                            padding: EdgeInsets.all(12),
                            child: SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2)),
                          )
                        : const Icon(Icons.search),
                    helperText: _fromBranchId == null
                        ? 'Choose the source branch first'
                        : (_held != null && _held!.isEmpty ? 'Nothing in stock at this branch' : null),
                  ),
                  child: Text(
                    product == null ? 'Search product' : product.name,
                    style: product == null ? TextStyle(color: Theme.of(context).hintColor) : null,
                  ),
                ),
              ),
              const SizedBox(height: 12),
              TextFormField(
                controller: _qtyCtrl,
                decoration: InputDecoration(
                  labelText: 'Quantity *',
                  helperText: product == null
                      ? null
                      : 'Available at source: ${fmtQty(product.qty)} ${product.unit}',
                ),
                keyboardType: const TextInputType.numberWithOptions(decimal: true),
                validator: (v) {
                  if (v == null || v.isEmpty) return 'Required';
                  final q = double.tryParse(v);
                  if (q == null || q <= 0) return 'Must be > 0';
                  if (product != null && q > product.qty) {
                    return 'Only ${fmtQty(product.qty)} ${product.unit} available';
                  }
                  return null;
                },
              ),
              const SizedBox(height: 12),
              TextFormField(
                controller: _notesCtrl,
                decoration: const InputDecoration(labelText: 'Notes'),
                maxLines: 2,
                textCapitalization: TextCapitalization.sentences,
              ),
              if (_error != null) ...[
                const SizedBox(height: 12),
                Text(_error!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
              ],
              const SizedBox(height: 20),
              FilledButton(
                onPressed: _loading ? null : _submit,
                child: _loading
                    ? const SizedBox(
                        height: 18,
                        width: 18,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : const Text('Transfer'),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Pick a product by typing part of its name.
class _ProductSearchSheet extends StatefulWidget {
  final List<_Held> items;
  const _ProductSearchSheet({required this.items});

  @override
  State<_ProductSearchSheet> createState() => _ProductSearchSheetState();
}

class _ProductSearchSheetState extends State<_ProductSearchSheet> {
  String _q = '';

  @override
  Widget build(BuildContext context) {
    final q = _q.trim().toLowerCase();
    final shown = q.isEmpty
        ? widget.items
        : widget.items.where((i) => i.name.toLowerCase().contains(q)).toList();
    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.of(context).viewInsets.bottom),
      child: SizedBox(
        height: MediaQuery.of(context).size.height * 0.75,
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 16, 16, 8),
              child: TextField(
                autofocus: true,
                decoration: const InputDecoration(
                  hintText: 'Search product',
                  prefixIcon: Icon(Icons.search),
                  border: OutlineInputBorder(),
                  isDense: true,
                ),
                onChanged: (v) => setState(() => _q = v),
              ),
            ),
            Expanded(
              child: shown.isEmpty
                  ? const Center(child: Text('No product found', style: TextStyle(color: Colors.grey)))
                  : ListView.builder(
                      itemCount: shown.length,
                      itemBuilder: (_, i) {
                        final it = shown[i];
                        return ListTile(
                          title: Text(it.name),
                          trailing: Text('${fmtQty(it.qty)} ${it.unit}', style: const TextStyle(color: Colors.grey)),
                          onTap: () => Navigator.pop(context, it),
                        );
                      },
                    ),
            ),
          ],
        ),
      ),
    );
  }
}
