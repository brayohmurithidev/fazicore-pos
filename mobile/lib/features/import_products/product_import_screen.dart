import 'dart:convert';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/foundation.dart' show Uint8List;
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:share_plus/share_plus.dart';

import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/providers.dart';
import '../manage/manage_repository.dart';
import '../products/products_repository.dart';
import '../sync/sync_engine.dart';

/// Columns (same file as the desktop import):
/// name, price, description, sku, barcode, category, cost, unit, vat_rate, min_stock,
/// stock_quantity, units (Name:HowMany:Price;Name:HowMany:Price), variant_of.
class _Row {
  final int line;
  final String name;
  final double? price;
  final String description, sku, barcode, category, unit, variantOf;
  final double? cost;
  final double vat, minStock, stock;
  final List<Map<String, dynamic>> units;
  String? problem;
  _Row({
    required this.line,
    required this.name,
    required this.price,
    required this.description,
    required this.sku,
    required this.barcode,
    required this.category,
    required this.cost,
    required this.unit,
    required this.vat,
    required this.minStock,
    required this.stock,
    required this.units,
    required this.variantOf,
  });

  /// A parent product made from a variant row whose parent was not in the file.
  _Row copyAsParent() => _Row(
        line: line, name: variantOf, price: price, description: '', sku: '', barcode: '',
        category: category, cost: cost, unit: unit, vat: vat, minStock: minStock, stock: 0,
        units: const [], variantOf: '',
      );
}

/// Small CSV reader: quoted fields, doubled quotes, commas and line breaks inside quotes.
List<List<String>> parseCsv(String text) {
  final rows = <List<String>>[];
  var row = <String>[];
  final cell = StringBuffer();
  var quoted = false;
  for (var i = 0; i < text.length; i++) {
    final c = text[i];
    if (quoted) {
      if (c == '"') {
        if (i + 1 < text.length && text[i + 1] == '"') {
          cell.write('"');
          i++;
        } else {
          quoted = false;
        }
      } else {
        cell.write(c);
      }
    } else if (c == '"') {
      quoted = true;
    } else if (c == ',') {
      row.add(cell.toString());
      cell.clear();
    } else if (c == '\n' || c == '\r') {
      if (c == '\r' && i + 1 < text.length && text[i + 1] == '\n') i++;
      row.add(cell.toString());
      cell.clear();
      if (row.any((e) => e.trim().isNotEmpty)) rows.add(row);
      row = <String>[];
    } else {
      cell.write(c);
    }
  }
  row.add(cell.toString());
  if (row.any((e) => e.trim().isNotEmpty)) rows.add(row);
  return rows;
}

List<Map<String, dynamic>> _parseUnits(String s) {
  final out = <Map<String, dynamic>>[];
  for (final part in s.split(';')) {
    final bits = part.split(':').map((e) => e.trim()).toList();
    if (bits.length < 2 || bits[0].isEmpty) continue;
    final factor = double.tryParse(bits[1]);
    if (factor == null || factor <= 0) continue;
    out.add({
      'name': bits[0],
      'conversion_factor': factor,
      'price': bits.length > 2 ? double.tryParse(bits[2]) : null,
    });
  }
  return out;
}

class ProductImportScreen extends ConsumerStatefulWidget {
  const ProductImportScreen({super.key});

  @override
  ConsumerState<ProductImportScreen> createState() => _ProductImportScreenState();
}

class _ProductImportScreenState extends ConsumerState<ProductImportScreen> {
  List<_Row>? _rows;
  String? _fileName;
  String? _error;
  bool _busy = false;

  /// Hands the user a ready-made CSV (header + 3 example rows) to fill in.
  Future<void> _shareTemplate() async {
    const csv = 'name,price,cost,category,sku,barcode,unit,vat_rate,min_stock,stock_quantity,description,units,variant_of\n'
        'Oxford Shoes,4500,3000,Footwear,SHO-001,,piece,0.16,5,15,Black leather,,\n'
        'Soda 500ml,60,45,Drinks,,,piece,0.16,24,120,,Crate:24:1300,\n'
        'Large,1800,1200,Clothing,TSH-L,,piece,0.16,5,10,,,T-Shirt\n';
    await SharePlus.instance.share(ShareParams(
      files: [XFile.fromData(Uint8List.fromList(utf8.encode(csv)), mimeType: 'text/csv', name: 'fazistore_products_template.csv')],
      subject: 'Fazistore products template',
    ));
  }

  Future<void> _pick() async {
    setState(() => _error = null);
    final res = await FilePicker.platform.pickFiles(
      type: FileType.custom,
      allowedExtensions: const ['csv', 'txt'],
      withData: true,
    );
    final f = res?.files.single;
    if (f == null || f.bytes == null) return;
    final grid = parseCsv(utf8.decode(f.bytes!, allowMalformed: true).replaceFirst('﻿', ''));
    if (grid.length < 2) {
      setState(() => _error = 'That file has no rows. Save your sheet as CSV and try again.');
      return;
    }
    final headers = grid.first.map((h) => h.trim().toLowerCase()).toList();
    if (!headers.contains('name') || !headers.contains('price')) {
      setState(() => _error = 'The file needs a "name" and a "price" column in the first row.');
      return;
    }
    String col(List<String> r, String k) {
      final i = headers.indexOf(k);
      return i < 0 || i >= r.length ? '' : r[i].trim();
    }

    final rows = <_Row>[];
    for (var n = 1; n < grid.length; n++) {
      final r = grid[n];
      final price = double.tryParse(col(r, 'price'));
      final row = _Row(
        line: n + 1,
        name: col(r, 'name'),
        price: price,
        description: col(r, 'description'),
        sku: col(r, 'sku'),
        barcode: col(r, 'barcode'),
        category: col(r, 'category'),
        cost: double.tryParse(col(r, 'cost')),
        unit: col(r, 'unit').isEmpty ? 'piece' : col(r, 'unit'),
        vat: double.tryParse(col(r, 'vat_rate')) ?? 0.16,
        minStock: double.tryParse(col(r, 'min_stock')) ?? 10,
        stock: double.tryParse(col(r, 'stock_quantity')) ?? 0,
        units: _parseUnits(col(r, 'units')),
        variantOf: col(r, 'variant_of'),
      );
      if (row.name.isEmpty) {
        row.problem = 'No name';
      } else if (price == null || price < 0) {
        row.problem = 'Price is missing or not a number';
      }
      rows.add(row);
    }
    setState(() {
      _rows = rows;
      _fileName = f.name;
    });
  }

  String _key(String s) => s.trim().toLowerCase();

  Future<void> _import() async {
    final rows = _rows!.where((r) => r.problem == null).toList();
    if (rows.isEmpty) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    final api = ref.read(apiClientProvider).dio;
    final skipped = <String>[];
    var created = 0, variantCount = 0;
    try {
      // categories that do not exist yet
      final cats = {for (final c in await ref.read(categoriesProvider.future)) _key(c.name): c.id};
      for (final name in {for (final r in rows) if (r.category.isNotEmpty) r.category}) {
        if (!cats.containsKey(_key(name))) {
          cats[_key(name)] = await createCategory(ref, name: name);
        }
      }
      int? catId(_Row r) => r.category.isEmpty ? null : cats[_key(r.category)];

      final parents = rows.where((r) => r.variantOf.isEmpty).toList();
      final kids = rows.where((r) => r.variantOf.isNotEmpty).toList();
      final parentNames = {for (final p in parents) _key(p.name)};
      final kidsOf = <String, List<_Row>>{};
      final orphans = <_Row>[];
      for (final k in kids) {
        final pk = _key(k.variantOf);
        if (parentNames.contains(pk)) {
          kidsOf.putIfAbsent(pk, () => []).add(k);
        } else {
          orphans.add(k);
        }
      }

      Map<String, dynamic> body(_Row r, double stock) => {
            'name': r.name,
            'price': r.price,
            if (r.description.isNotEmpty) 'description': r.description,
            if (r.sku.isNotEmpty) 'sku': r.sku,
            if (r.barcode.isNotEmpty) 'barcode': r.barcode,
            'category_id': catId(r),
            'cost': r.cost,
            'unit': r.unit,
            'vat_rate': r.vat,
            'min_stock': r.minStock,
            'initial_stock': stock,
          };

      Future<void> attach(int parentId, String parentName, List<_Row> list) async {
        for (final k in list) {
          try {
            await api.post('/products/$parentId/variants', data: {
              'attributes': {'Option': k.name},
              'sku': k.sku.isEmpty ? null : k.sku,
              'barcode': k.barcode.isEmpty ? null : k.barcode,
              'price': k.price,
              'cost': k.cost,
              'initial_stock': k.stock,
            });
            variantCount++;
          } catch (e) {
            skipped.add('$parentName - ${k.name}: ${apiError(e)}');
          }
        }
      }

      final plain = parents.where((r) => r.units.isEmpty && !kidsOf.containsKey(_key(r.name))).toList();
      final rich = parents.where((r) => !plain.contains(r)).toList();

      if (plain.isNotEmpty) {
        final res = await api.post('/products/bulk', data: [for (final r in plain) body(r, r.stock)]);
        created += (res.data['created'] as num).toInt();
      }
      for (final r in rich) {
        try {
          final mine = kidsOf[_key(r.name)] ?? const <_Row>[];
          final res = await api.post('/products/', data: body(r, mine.isEmpty ? r.stock : 0));
          final id = res.data['id'] as int;
          for (final u in r.units) {
            await api.post('/products/$id/units', data: u);
          }
          created++;
          await attach(id, r.name, mine);
        } catch (e) {
          skipped.add('${r.name}: ${apiError(e)}');
        }
      }
      if (orphans.isNotEmpty) {
        final existing = await ref.read(productsProvider.future);
        final byName = {for (final p in existing) _key(p.name): p.id};
        for (final k in orphans) {
          var id = byName[_key(k.variantOf)];
          if (id == null) {
            // The parent is not in the shop or the file: create it from the first option so the file still imports.
            try {
              final res = await api.post('/products/', data: body(k.copyAsParent(), 0));
              id = res.data['id'] as int;
              byName[_key(k.variantOf)] = id;
              created++;
            } catch (e) {
              skipped.add('${k.name}: could not create "${k.variantOf}": ${apiError(e)}');
              continue;
            }
          }
          await attach(id, k.variantOf, [k]);
        }
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = '${apiError(e)} (${created} products were added before this stopped)';
        });
      }
      return;
    }
    ref.invalidate(productsProvider);
    ref.invalidate(categoriesProvider);
    ref.read(syncControllerProvider.notifier).syncNow(); // keep Sell and Products fresh
    if (!mounted) return;
    setState(() => _busy = false);
    await showDialog<void>(
      context: context,
      builder: (_) => AlertDialog(
        title: const Text('Import finished'),
        content: SingleChildScrollView(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
            Text('Added $created products${variantCount > 0 ? ' and $variantCount variants' : ''}.'),
            if (skipped.isNotEmpty) ...[
              const SizedBox(height: 12),
              Text('${skipped.length} could not be added:', style: const TextStyle(fontWeight: FontWeight.w600)),
              for (final s in skipped) Text(s, style: const TextStyle(color: Colors.red, fontSize: 13)),
            ],
          ]),
        ),
        actions: [TextButton(onPressed: () => Navigator.pop(context), child: const Text('OK'))],
      ),
    );
    if (mounted) Navigator.of(context).pop();
  }

  @override
  Widget build(BuildContext context) {
    final rows = _rows;
    final good = rows?.where((r) => r.problem == null).length ?? 0;
    return Scaffold(
      appBar: AppBar(title: const Text('Import products')),
      bottomNavigationBar: rows == null
          ? null
          : SafeArea(
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: FilledButton(
                  style: FilledButton.styleFrom(padding: const EdgeInsets.symmetric(vertical: 16)),
                  onPressed: _busy || good == 0 ? null : _import,
                  child: _busy
                      ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
                      : Text('Import $good row${good == 1 ? '' : 's'}'),
                ),
              ),
            ),
      body: rows == null
          ? ListView(padding: const EdgeInsets.all(24), children: [
              const Icon(Icons.upload_file, size: 56, color: Colors.grey),
              const SizedBox(height: 12),
              const Text(
                'Add many products at once from a CSV file (in Excel or Google Sheets choose Save as CSV).',
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: 16),
              const Text(
                'First row must have: name, price. Optional: description, sku, barcode, category, cost, unit, vat_rate, min_stock, stock_quantity, units, variant_of.\n\n'
                'units looks like Crate:24:1800;Pack:6:480 (name, how many in one, price). For variants, give the option as the name (Large) and the product it belongs to in variant_of (T-Shirt).',
                style: TextStyle(color: Colors.grey, fontSize: 13),
              ),
              if (_error != null) ...[
                const SizedBox(height: 12),
                Text(_error!, style: const TextStyle(color: Colors.red)),
              ],
              const SizedBox(height: 24),
              FilledButton.icon(onPressed: _pick, icon: const Icon(Icons.folder_open), label: const Text('Choose CSV file')),
              const SizedBox(height: 8),
              OutlinedButton.icon(
                onPressed: _shareTemplate,
                icon: const Icon(Icons.download_outlined),
                label: const Text('Download template'),
              ),
            ])
          : ListView(
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 16),
              children: [
                Text('$_fileName · $good ready${rows.length - good > 0 ? ' · ${rows.length - good} need fixing (skipped)' : ''}',
                    style: const TextStyle(color: Colors.grey)),
                if (_error != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 8),
                    child: Text(_error!, style: const TextStyle(color: Colors.red)),
                  ),
                const SizedBox(height: 8),
                for (final r in rows)
                  Card(
                    color: r.problem == null ? null : Colors.red.withOpacity(0.08),
                    child: ListTile(
                      dense: true,
                      title: Text(r.name.isEmpty ? '(no name)' : r.name),
                      subtitle: Text(r.problem != null
                          ? 'Row ${r.line}: ${r.problem}'
                          : [
                              if (r.variantOf.isNotEmpty) 'variant of ${r.variantOf}',
                              if (r.category.isNotEmpty) r.category,
                              if (r.stock > 0) '${r.stock.toStringAsFixed(r.stock == r.stock.roundToDouble() ? 0 : 2)} in stock',
                              if (r.units.isNotEmpty) '${r.units.length} units',
                            ].join(' · ')),
                      trailing: r.price == null ? null : Text(kes(r.price!), style: const TextStyle(fontWeight: FontWeight.w600)),
                    ),
                  ),
                TextButton(onPressed: _busy ? null : _pick, child: const Text('Choose a different file')),
              ],
            ),
    );
  }
}
