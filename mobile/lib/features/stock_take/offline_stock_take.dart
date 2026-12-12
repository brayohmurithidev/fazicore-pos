// A stock take done with no internet. The product list and expected numbers are copied from this
// phone's saved catalogue; when finished, the counts are queued as one "stock.count" change and
// sent when the connection is back (the server works out each correction itself).
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/api_client.dart';
import '../../core/db/app_database.dart';
import '../../core/providers.dart';
import '../../core/qty.dart';
import '../sync/outbox.dart';

const _kDraft = 'offline_count_v1';

class _Line {
  _Line(this.id, this.name, this.sku, this.barcode, this.unit, this.expected, [this.counted]);
  final int id;
  final String name;
  final String? sku;
  final String? barcode;
  final String? unit;
  final double expected;
  double? counted;

  Map<String, dynamic> toJson() => {
        'id': id, 'name': name, 'sku': sku, 'barcode': barcode, 'unit': unit,
        'expected': expected, 'counted': counted,
      };

  static _Line fromJson(Map<String, dynamic> j) => _Line(
        j['id'] as int, j['name'] as String, j['sku'] as String?, j['barcode'] as String?,
        j['unit'] as String?, parseQty(j['expected']),
        j['counted'] == null ? null : parseQty(j['counted']),
      );
}

/// True when an offline stock take is already started on this phone.
Future<bool> hasOfflineCount(AppDatabase db) async => (await db.getMeta(_kDraft)) != null;

class OfflineStockTakeScreen extends ConsumerStatefulWidget {
  const OfflineStockTakeScreen({super.key});

  @override
  ConsumerState<OfflineStockTakeScreen> createState() => _OfflineStockTakeScreenState();
}

class _OfflineStockTakeScreenState extends ConsumerState<OfflineStockTakeScreen> {
  List<_Line>? _lines;
  final Map<int, TextEditingController> _ctrls = {};
  String _search = '';
  bool _busy = false;

  AppDatabase get _db => ref.read(appDatabaseProvider);

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    for (final c in _ctrls.values) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _load() async {
    final raw = await _db.getMeta(_kDraft);
    List<_Line> lines;
    if (raw != null && raw.isNotEmpty) {
      lines = ((jsonDecode(raw) as Map)['lines'] as List)
          .map((e) => _Line.fromJson(e as Map<String, dynamic>))
          .toList();
    } else {
      final products = await _db.allProducts();
      lines = [
        for (final p in products)
          if (p.isActive && p.trackInventory)
            _Line(p.id, p.name, p.sku, p.barcode, p.unit, parseQty(p.stockQuantity)),
      ];
      await _saveDraft(lines);
    }
    if (mounted) setState(() => _lines = lines);
  }

  Future<void> _saveDraft(List<_Line> lines) =>
      _db.setMeta(_kDraft, jsonEncode({'lines': [for (final l in lines) l.toJson()]}));

  TextEditingController _ctrl(_Line l) => _ctrls.putIfAbsent(
        l.id,
        () => TextEditingController(text: l.counted == null ? '' : fmtQty(l.counted!)),
      );

  void _toast(String m) => ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(m)));

  Future<void> _saveAndClose() async {
    await _saveDraft(_lines!);
    if (mounted) context.pop();
  }

  Future<void> _discard() async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (_) => AlertDialog(
        title: const Text('Throw away this stock take?'),
        content: const Text('Your counts will be deleted. Stock stays as it is.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('No')),
          FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('Throw away')),
        ],
      ),
    );
    if (ok != true) return;
    await _db.setMeta(_kDraft, '');
    if (mounted) context.pop();
  }

  Future<void> _finish() async {
    final counted = _lines!.where((l) => l.counted != null).toList();
    final diffs = counted.where((l) => parseQty(l.counted! - l.expected) != 0).toList();
    final go = await showDialog<bool>(
      context: context,
      builder: (_) => AlertDialog(
        title: const Text('Review'),
        content: SizedBox(
          width: double.maxFinite,
          child: diffs.isEmpty
              ? Text('${counted.length} products counted. Everything matches.')
              : Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('${counted.length} counted, ${diffs.length} will change:'),
                    const SizedBox(height: 8),
                    Flexible(
                      child: ListView(
                        shrinkWrap: true,
                        children: [
                          for (final l in diffs)
                            ListTile(
                              dense: true,
                              contentPadding: EdgeInsets.zero,
                              title: Text(l.name),
                              subtitle: Text('${fmtQty(l.expected)} → ${fmtQty(l.counted!)}'),
                            ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 8),
                    const Text(
                      'Saved on this phone and sent when you are back online. Products you did not count are left alone.',
                      style: TextStyle(color: Colors.grey, fontSize: 12),
                    ),
                  ],
                ),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Keep counting')),
          FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('Save')),
        ],
      ),
    );
    if (go != true || !mounted) return;
    setState(() => _busy = true);
    try {
      final slug = await ref.read(secureStoreProvider).orgSlug;
      await Outbox(_db).enqueue('stock.count', {
        'lines': [
          for (final l in counted)
            {
              'product_id': l.id,
              'expected_qty': qtyForJson(l.expected),
              'counted_qty': qtyForJson(l.counted!),
            },
        ],
      }, orgSlug: slug ?? '');
      await _db.setMeta(_kDraft, '');
      if (mounted) {
        _toast('Saved on this phone. It will be sent when you are back online.');
        context.pop();
      }
    } catch (e) {
      if (mounted) _toast(apiError(e));
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final lines = _lines;
    return Scaffold(
      appBar: AppBar(
        title: const Text('Stock take (offline)'),
        actions: [
          PopupMenuButton<String>(
            onSelected: (_) => _discard(),
            itemBuilder: (_) => const [PopupMenuItem(value: 'x', child: Text('Throw away'))],
          ),
        ],
      ),
      body: lines == null
          ? const Center(child: CircularProgressIndicator())
          : _body(lines),
    );
  }

  Widget _body(List<_Line> lines) {
    final q = _search.trim().toLowerCase();
    final shown = q.isEmpty
        ? lines
        : lines
            .where((l) =>
                l.name.toLowerCase().contains(q) ||
                (l.sku ?? '').toLowerCase().contains(q) ||
                (l.barcode ?? '').toLowerCase().contains(q))
            .toList();
    final counted = lines.where((l) => l.counted != null).length;
    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 4),
          child: TextField(
            decoration: const InputDecoration(
              prefixIcon: Icon(Icons.search),
              hintText: 'Search or scan barcode',
              border: OutlineInputBorder(),
              isDense: true,
            ),
            onChanged: (v) => setState(() => _search = v),
          ),
        ),
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
          child: Row(children: [
            Text('$counted of ${lines.length} counted', style: const TextStyle(color: Colors.grey)),
          ]),
        ),
        Expanded(
          child: ListView.separated(
            itemCount: shown.length,
            separatorBuilder: (_, __) => const Divider(height: 1),
            itemBuilder: (_, i) {
              final l = shown[i];
              return ListTile(
                title: Text(l.name),
                subtitle: l.sku != null ? Text(l.sku!) : null,
                trailing: SizedBox(
                  width: 96,
                  child: TextField(
                    controller: _ctrl(l),
                    textAlign: TextAlign.center,
                    keyboardType: const TextInputType.numberWithOptions(decimal: true),
                    inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[0-9.]'))],
                    decoration: InputDecoration(
                      hintText: '0',
                      suffixText: l.unit,
                      border: const OutlineInputBorder(),
                      isDense: true,
                    ),
                    onChanged: (v) => setState(() {
                      final n = double.tryParse(v.trim());
                      l.counted = n == null ? null : parseQty(n);
                    }),
                  ),
                ),
              );
            },
          ),
        ),
        SafeArea(
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: Row(children: [
              Expanded(
                child: OutlinedButton(
                  onPressed: _busy ? null : _saveAndClose,
                  child: const Text('Save and exit'),
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: FilledButton(
                  onPressed: _busy || counted == 0 ? null : _finish,
                  child: const Text('Review'),
                ),
              ),
            ]),
          ),
        ),
      ],
    );
  }
}
