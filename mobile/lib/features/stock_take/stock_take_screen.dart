import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/qty.dart';
import '../sync/outbox.dart';
import 'stock_take_repository.dart';
import '../sync/sync_engine.dart';

/// List of stock takes with a button to start one.
class StockTakeScreen extends ConsumerStatefulWidget {
  const StockTakeScreen({super.key});

  @override
  ConsumerState<StockTakeScreen> createState() => _StockTakeScreenState();
}

class _StockTakeScreenState extends ConsumerState<StockTakeScreen> {
  bool _starting = false;

  Future<void> _start() async {
    setState(() => _starting = true);
    try {
      final id = await startStockCount(ref);
      if (mounted) context.push('/stock-take/$id');
    } catch (e) {
      if (!mounted) return;
      if (isNoConnection(e)) {
        context.push('/stock-take/offline');
      } else {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(apiError(e))));
      }
    } finally {
      if (mounted) setState(() => _starting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final async = ref.watch(stockCountsProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Stock take')),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: _starting ? null : _start,
        icon: const Icon(Icons.fact_check_outlined),
        label: const Text('Start stock take'),
      ),
      body: async.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (e, _) => isNoConnection(e)
            ? Center(
                child: Padding(
                  padding: const EdgeInsets.all(32),
                  child: Column(mainAxisSize: MainAxisSize.min, children: [
                    const Text('No internet. You can still count stock on this phone.',
                        textAlign: TextAlign.center, style: TextStyle(color: Colors.grey)),
                    const SizedBox(height: 16),
                    FilledButton(
                      onPressed: () => context.push('/stock-take/offline'),
                      child: const Text('Count offline'),
                    ),
                  ]),
                ),
              )
            : Center(child: Text(apiError(e), textAlign: TextAlign.center)),
        data: (counts) => counts.isEmpty
            ? const Center(
                child: Padding(
                  padding: EdgeInsets.all(32),
                  child: Text(
                    'Count what is on the shelf and the app corrects your stock for you.',
                    textAlign: TextAlign.center,
                    style: TextStyle(color: Colors.grey),
                  ),
                ),
              )
            : Builder(builder: (context) {
                final open = counts.where((c) => c.isOpen).toList();
                final past = counts.where((c) => !c.isOpen).toList();
                // One flat list: a header row, then its counts.
                final rows = <Object>[
                  if (open.isNotEmpty) 'In progress',
                  ...open,
                  if (past.isNotEmpty) 'History',
                  ...past,
                ];
                return ListView.builder(
                padding: const EdgeInsets.only(bottom: 88),
                itemCount: rows.length,
                itemBuilder: (_, i) {
                  final r = rows[i];
                  if (r is String) {
                    return Padding(
                      padding: const EdgeInsets.fromLTRB(16, 16, 16, 4),
                      child: Text(r,
                          style: const TextStyle(
                              fontWeight: FontWeight.w700, fontSize: 13, color: Colors.grey)),
                    );
                  }
                  final c = r as StockCountInfo;
                  return ListTile(
                    title: Text(c.name?.isNotEmpty == true ? c.name! : 'Stock take #${c.id}'),
                    subtitle: Text(
                      '${dateTimeShort(c.createdAt)} · ${c.linesCounted}/${c.linesTotal} counted',
                    ),
                    trailing: Chip(
                      label: Text(c.isOpen ? 'In progress' : (c.status == 'completed' ? 'Done' : 'Cancelled')),
                      visualDensity: VisualDensity.compact,
                    ),
                    onTap: () => context.push('/stock-take/${c.id}'),
                  );
                },
              );
              }),
      ),
    );
  }
}

/// Count screen. Expected stock is hidden while counting so people count what
/// they see; the review step shows the differences.
class StockTakeDetailScreen extends ConsumerStatefulWidget {
  final int countId;
  const StockTakeDetailScreen({super.key, required this.countId});

  @override
  ConsumerState<StockTakeDetailScreen> createState() => _StockTakeDetailScreenState();
}

class _StockTakeDetailScreenState extends ConsumerState<StockTakeDetailScreen> {
  List<CountLine>? _lines;
  final Map<int, TextEditingController> _ctrls = {};
  String _search = '';
  bool _busy = false;

  @override
  void dispose() {
    for (final c in _ctrls.values) {
      c.dispose();
    }
    super.dispose();
  }

  TextEditingController _ctrl(CountLine l) => _ctrls.putIfAbsent(
        l.id,
        () => TextEditingController(text: l.counted == null ? '' : fmtQty(l.counted!)),
      );

  void _toast(String m) =>
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(m)));

  Future<bool> _save() async {
    try {
      await saveStockCount(ref, widget.countId, _lines!);
      return true;
    } catch (e) {
      if (mounted) _toast(apiError(e));
      return false;
    }
  }

  Future<void> _saveAndClose() async {
    setState(() => _busy = true);
    final ok = await _save();
    if (!mounted) return;
    setState(() => _busy = false);
    if (ok) {
      ref.invalidate(stockCountsProvider);
      ref.read(syncControllerProvider.notifier).syncNow(); // keep Sell and Products fresh
      context.pop();
    }
  }

  Future<void> _review() async {
    setState(() => _busy = true);
    final ok = await _save();
    if (!mounted) return;
    setState(() => _busy = false);
    if (!ok) return;
    final counted = _lines!.where((l) => l.counted != null).toList();
    final diffs = counted.where((l) => l.difference != 0).toList();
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
                              title: Text(l.productName),
                              subtitle: Text('${fmtQty(l.expected)} → ${fmtQty(l.counted!)}'),
                              trailing: Text(
                                '${l.difference! > 0 ? '+' : ''}${fmtQty(l.difference!)}',
                                style: TextStyle(
                                  fontWeight: FontWeight.w700,
                                  color: l.difference! > 0 ? Colors.green : Colors.red,
                                ),
                              ),
                            ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 8),
                    const Text('Products you did not count are left alone.',
                        style: TextStyle(color: Colors.grey, fontSize: 12)),
                  ],
                ),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Keep counting')),
          FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('Update stock')),
        ],
      ),
    );
    if (go != true || !mounted) return;
    setState(() => _busy = true);
    try {
      await finishStockCount(ref, widget.countId);
      if (mounted) _toast('Stock updated');
    } catch (e) {
      if (mounted) _toast(apiError(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _cancel() async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (_) => AlertDialog(
        title: const Text('Cancel this stock take?'),
        content: const Text('Your counts will be thrown away. Stock stays as it is.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('No')),
          FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('Cancel it')),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    try {
      await cancelStockCount(ref, widget.countId);
      if (mounted) context.pop();
    } catch (e) {
      if (mounted) _toast(apiError(e));
    }
  }

  @override
  Widget build(BuildContext context) {
    final async = ref.watch(stockCountProvider(widget.countId));
    return Scaffold(
      appBar: AppBar(
        title: Text('Stock take #${widget.countId}'),
        actions: [
          if (async.valueOrNull?.isOpen ?? false)
            PopupMenuButton<String>(
              onSelected: (_) => _cancel(),
              itemBuilder: (_) => const [PopupMenuItem(value: 'cancel', child: Text('Cancel stock take'))],
            ),
        ],
      ),
      body: async.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (e, _) => Center(child: Text(apiError(e), textAlign: TextAlign.center)),
        data: (c) {
          _lines ??= c.lines;
          final lines = _lines!;
          if (!c.isOpen) return _Closed(count: c);
          final q = _search.trim().toLowerCase();
          final shown = q.isEmpty
              ? lines
              : lines
                  .where((l) =>
                      l.productName.toLowerCase().contains(q) ||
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
                      title: Text(l.productName),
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
                        onPressed: _busy || counted == 0 ? null : _review,
                        child: const Text('Review'),
                      ),
                    ),
                  ]),
                ),
              ),
            ],
          );
        },
      ),
    );
  }
}

class _Closed extends StatelessWidget {
  final StockCountInfo count;
  const _Closed({required this.count});

  @override
  Widget build(BuildContext context) {
    final changed = count.lines.where((l) => (l.appliedChange ?? 0) != 0).toList();
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Text(count.status == 'completed' ? 'Completed' : 'Cancelled',
            style: const TextStyle(fontSize: 18, fontWeight: FontWeight.bold)),
        const SizedBox(height: 4),
        Text('${count.linesCounted} of ${count.linesTotal} products counted',
            style: const TextStyle(color: Colors.grey)),
        if (count.status == 'completed') ...[
          const SizedBox(height: 16),
          Text(changed.isEmpty ? 'No stock changes.' : 'Stock changes',
              style: const TextStyle(fontWeight: FontWeight.w600)),
          for (final l in changed)
            ListTile(
              dense: true,
              contentPadding: EdgeInsets.zero,
              title: Text(l.productName),
              trailing: Text(
                '${l.appliedChange! > 0 ? '+' : ''}${fmtQty(l.appliedChange!)}',
                style: TextStyle(
                    fontWeight: FontWeight.w700,
                    color: l.appliedChange! > 0 ? Colors.green : Colors.red),
              ),
            ),
        ],
      ],
    );
  }
}
