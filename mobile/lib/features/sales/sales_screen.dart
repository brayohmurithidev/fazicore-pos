import 'dart:async';
import '../branch/branch_switcher.dart';
import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';
import 'package:share_plus/share_plus.dart';

import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/theme.dart';
import '../../core/widgets/app_select.dart';
import '../../core/widgets/mpesa_logo.dart';
import '../alerts/alerts.dart';
import 'sales_repository.dart';

class SalesScreen extends ConsumerStatefulWidget {
  const SalesScreen({super.key});

  @override
  ConsumerState<SalesScreen> createState() => _SalesScreenState();
}

class _SalesScreenState extends ConsumerState<SalesScreen> {
  final _searchCtrl = TextEditingController();
  Timer? _debounce;

  @override
  void dispose() {
    _debounce?.cancel();
    _searchCtrl.dispose();
    super.dispose();
  }

  void _onSearch(String v) {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 350), () {
      final f = ref.read(salesFilterProvider);
      ref.read(salesFilterProvider.notifier).state = f.copyWith(search: v);
    });
  }

  @override
  Widget build(BuildContext context) {
    final async = ref.watch(salesProvider);
    final filter = ref.watch(salesFilterProvider);

    return Scaffold(
      appBar: AppBar(
        title: const Text('Sales'),
        actions: [
          const BranchSwitcher(),
          const AlertsBell(),
          IconButton(
            tooltip: 'Filters',
            icon: Badge(
              isLabelVisible: filter.activeCount > 0,
              label: Text('${filter.activeCount}'),
              child: const Icon(Icons.tune),
            ),
            onPressed: () => _openFilters(context),
          ),
          IconButton(
            tooltip: 'Export CSV',
            icon: const Icon(Icons.ios_share),
            onPressed: () => _export(async.valueOrNull ?? const []),
          ),
        ],
      ),
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
            child: TextField(
              controller: _searchCtrl,
              onChanged: _onSearch,
              decoration: InputDecoration(
                hintText: 'Search order # or customer',
                prefixIcon: const Icon(Icons.search),
                isDense: true,
                border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
                suffixIcon: _searchCtrl.text.isEmpty
                    ? null
                    : IconButton(
                        icon: const Icon(Icons.clear),
                        onPressed: () { _searchCtrl.clear(); _onSearch(''); },
                      ),
              ),
            ),
          ),
          const _QuickFilters(),
          if (filter.isActive) _ActiveChips(filter: filter),
          if (async.valueOrNull != null && async.value!.isNotEmpty)
            _SummaryBar(orders: async.value!, filter: filter),
          Expanded(
            child: RefreshIndicator(
              onRefresh: () => ref.refresh(salesProvider.future),
              child: async.when(
                loading: () => const Center(child: CircularProgressIndicator()),
                error: (e, _) => ListView(
                  children: [
                    const SizedBox(height: 120),
                    Center(child: Text(apiError(e), textAlign: TextAlign.center)),
                    const SizedBox(height: 12),
                    Center(child: FilledButton(onPressed: () => ref.refresh(salesProvider), child: const Text('Retry'))),
                  ],
                ),
                data: (orders) {
                  if (orders.isEmpty) {
                    return ListView(children: [
                      const SizedBox(height: 120),
                      Center(child: Text(filter.isActive ? 'No sales match these filters' : 'No sales yet',
                          style: const TextStyle(color: Colors.grey))),
                    ]);
                  }
                  // Group by day, newest first, with a total per day.
                  final rows = <Object>[];
                  String? lastDay;
                  for (final o in orders) {
                    final day = DateFormat('yyyy-MM-dd').format(o.createdAt.toLocal());
                    if (day != lastDay) {
                      lastDay = day;
                      final same = orders.where((x) =>
                          DateFormat('yyyy-MM-dd').format(x.createdAt.toLocal()) == day);
                      rows.add(_DayHeader(
                        date: o.createdAt.toLocal(),
                        count: same.length,
                        total: same.where((x) => !x.isVoided).fold<num>(0, (a, x) => a + x.total),
                      ));
                    }
                    rows.add(o);
                  }
                  return ListView.builder(
                    padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
                    itemCount: rows.length,
                    itemBuilder: (_, i) {
                      final r = rows[i];
                      if (r is _DayHeader) return r;
                      return Padding(
                        padding: const EdgeInsets.only(bottom: 8),
                        child: _SaleTile(r as Order),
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

  Future<void> _openFilters(BuildContext context) async {
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => const _FilterSheet(),
    );
  }

  Future<void> _export(List<Order> orders) async {
    if (orders.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Nothing to export')));
      return;
    }
    final df = DateFormat('yyyy-MM-dd HH:mm');
    final rows = <String>['Order,Date,Cashier,Payment,Status,Items,Total'];
    for (final o in orders) {
      String esc(String s) => '"${s.replaceAll('"', '""')}"';
      rows.add([
        esc(o.orderNumber),
        esc(df.format(o.createdAt)),
        esc(o.cashierName ?? ''),
        o.paymentMethod,
        o.status,
        '${o.items.length}',
        o.total.toStringAsFixed(2),
      ].join(','));
    }
    final stamp = DateFormat('yyyyMMdd_HHmm').format(DateTime.now());
    await SharePlus.instance.share(ShareParams(
      files: [XFile.fromData(
        Uint8List.fromList(utf8.encode(rows.join('\n'))),
        mimeType: 'text/csv',
        name: 'sales_$stamp.csv',
      )],
      subject: 'Sales export',
    ));
  }
}

/// One-tap ranges and the Credit filter, so the common questions need no filter sheet.
class _QuickFilters extends ConsumerWidget {
  const _QuickFilters();

  static DateTime _day(DateTime d) => DateTime(d.year, d.month, d.day);

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final f = ref.watch(salesFilterProvider);
    final n = ref.read(salesFilterProvider.notifier);
    final today = _day(DateTime.now());
    final yesterday = today.subtract(const Duration(days: 1));
    bool isDay(DateTime d) => f.from != null && f.to != null && _day(f.from!) == d && _day(f.to!) == d;
    final allDates = f.from == null && f.to == null;

    Widget chip(String label, bool on, VoidCallback tap) => Padding(
          padding: const EdgeInsets.only(right: 8),
          child: ChoiceChip(label: Text(label), selected: on, onSelected: (_) => tap()),
        );

    return SizedBox(
      height: 40,
      child: ListView(
        scrollDirection: Axis.horizontal,
        padding: const EdgeInsets.symmetric(horizontal: 16),
        children: [
          chip('All', allDates && f.paymentMethod == null, () => n.state = f.copyWith(clearDates: true, clearPayment: true)),
          chip('Today', isDay(today), () => n.state = f.copyWith(from: today, to: today)),
          chip('Yesterday', isDay(yesterday), () => n.state = f.copyWith(from: yesterday, to: yesterday)),
          chip('Credit', f.paymentMethod == 'credit',
              () => n.state = f.paymentMethod == 'credit' ? f.copyWith(clearPayment: true) : f.copyWith(paymentMethod: 'credit')),
        ],
      ),
    );
  }
}

class _SummaryBar extends StatelessWidget {
  final List<Order> orders;
  final SalesFilter filter;
  const _SummaryBar({required this.orders, required this.filter});

  String get _scope {
    final t = DateTime.now();
    final today = DateTime(t.year, t.month, t.day);
    final y = today.subtract(const Duration(days: 1));
    DateTime? d(DateTime? x) => x == null ? null : DateTime(x.year, x.month, x.day);
    if (d(filter.from) == today && d(filter.to) == today) return 'Today';
    if (d(filter.from) == y && d(filter.to) == y) return 'Yesterday';
    if (filter.from == null && filter.to == null) return 'Latest ${orders.length >= 200 ? '200 ' : ''}sales';
    return 'Selected dates';
  }

  @override
  Widget build(BuildContext context) {
    final completed = orders.where((o) => !o.isVoided);
    final total = completed.fold<num>(0, (s, o) => s + o.total);
    return Container(
      width: double.infinity,
      margin: const EdgeInsets.fromLTRB(16, 4, 16, 8),
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
      decoration: BoxDecoration(
        color: AppColors.brand.withValues(alpha: 0.08),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Row(
        children: [
          Text('$_scope · ${orders.length} sale${orders.length == 1 ? '' : 's'}',
              style: const TextStyle(fontWeight: FontWeight.w600)),
          const Spacer(),
          Text(kes(total), style: const TextStyle(fontWeight: FontWeight.bold, color: AppColors.brand)),
        ],
      ),
    );
  }
}

class _ActiveChips extends ConsumerWidget {
  final SalesFilter filter;
  const _ActiveChips({required this.filter});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final notifier = ref.read(salesFilterProvider.notifier);
    final df = DateFormat('d MMM');
    final chips = <Widget>[];

    if (filter.paymentMethod != null) {
      chips.add(_chip(_methodLabel(filter.paymentMethod!),
          () => notifier.state = filter.copyWith(clearPayment: true)));
    }
    if (filter.from != null || filter.to != null) {
      final label = filter.from != null && filter.to != null
          ? '${df.format(filter.from!)} – ${df.format(filter.to!)}'
          : filter.from != null
              ? 'From ${df.format(filter.from!)}'
              : 'Until ${df.format(filter.to!)}';
      chips.add(_chip(label, () => notifier.state = filter.copyWith(clearDates: true)));
    }
    if (chips.isEmpty) return const SizedBox.shrink();

    return Container(
      alignment: Alignment.centerLeft,
      padding: const EdgeInsets.fromLTRB(16, 0, 16, 4),
      child: Wrap(spacing: 8, children: chips),
    );
  }

  Widget _chip(String label, VoidCallback onClear) => Chip(
        label: Text(label, style: const TextStyle(fontSize: 12)),
        onDeleted: onClear,
        deleteIcon: const Icon(Icons.close, size: 16),
        visualDensity: VisualDensity.compact,
        materialTapTargetSize: MaterialTapTargetSize.shrinkWrap,
      );

  static String _methodLabel(String m) => switch (m) {
        'cash' => 'Cash',
        'mpesa' => 'M-Pesa',
        'credit' => 'Credit',
        'mpesa_cash' => 'M-Pesa + Cash',
        _ => m,
      };
}

class _FilterSheet extends ConsumerStatefulWidget {
  const _FilterSheet();

  @override
  ConsumerState<_FilterSheet> createState() => _FilterSheetState();
}

class _FilterSheetState extends ConsumerState<_FilterSheet> {
  late SalesFilter _draft = ref.read(salesFilterProvider);

  @override
  Widget build(BuildContext context) {
    final df = DateFormat('d MMM yyyy');
    return Padding(
      padding: EdgeInsets.fromLTRB(16, 0, 16, 16 + MediaQuery.of(context).viewInsets.bottom),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Align(
            alignment: Alignment.centerLeft,
            child: Text('Filter sales', style: Theme.of(context).textTheme.titleLarge),
          ),
          const SizedBox(height: 16),
          AppSelect<String>(
            label: 'Payment method',
            hint: 'Any method',
            value: _draft.paymentMethod,
            options: const [
              SelectOption('Any method', null),
              SelectOption('Cash', 'cash'),
              SelectOption('M-Pesa', 'mpesa'),
              SelectOption('Credit', 'credit'),
              SelectOption('M-Pesa + Cash', 'mpesa_cash'),
            ],
            onChanged: (v) => setState(() => _draft = _draft.copyWith(paymentMethod: v, clearPayment: v == null)),
          ),
          const SizedBox(height: 16),
          Row(
            children: [
              Expanded(child: _dateField('From', _draft.from, df, (d) => setState(() => _draft = _draft.copyWith(from: d)))),
              const SizedBox(width: 12),
              Expanded(child: _dateField('To', _draft.to, df, (d) => setState(() => _draft = _draft.copyWith(to: d)))),
            ],
          ),
          const SizedBox(height: 20),
          Row(
            children: [
              Expanded(
                child: OutlinedButton(
                  onPressed: () {
                    ref.read(salesFilterProvider.notifier).state =
                        SalesFilter(search: ref.read(salesFilterProvider).search);
                    Navigator.pop(context);
                  },
                  child: const Text('Clear'),
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: FilledButton(
                  onPressed: () {
                    final cur = ref.read(salesFilterProvider);
                    ref.read(salesFilterProvider.notifier).state = _draft.copyWith(search: cur.search);
                    Navigator.pop(context);
                  },
                  child: const Text('Apply'),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _dateField(String label, DateTime? value, DateFormat df, ValueChanged<DateTime> onPick) {
    return InkWell(
      onTap: () async {
        final picked = await showDatePicker(
          context: context,
          initialDate: value ?? DateTime.now(),
          firstDate: DateTime(2023),
          lastDate: DateTime.now(),
        );
        if (picked != null) onPick(picked);
      },
      child: InputDecorator(
        decoration: InputDecoration(
          labelText: label,
          border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
          isDense: true,
        ),
        child: Text(value != null ? df.format(value) : 'Any',
            style: TextStyle(color: value != null ? null : Colors.grey)),
      ),
    );
  }
}

class _DayHeader extends StatelessWidget {
  final DateTime date;
  final int count;
  final num total;
  const _DayHeader({required this.date, required this.count, required this.total});

  @override
  Widget build(BuildContext context) {
    final now = DateTime.now();
    final today = DateTime(now.year, now.month, now.day);
    final d = DateTime(date.year, date.month, date.day);
    final label = d == today
        ? 'Today'
        : d == today.subtract(const Duration(days: 1))
            ? 'Yesterday'
            : DateFormat('EEE, d MMM').format(date);
    return Padding(
      padding: const EdgeInsets.fromLTRB(2, 14, 2, 8),
      child: Row(
        children: [
          Text(label, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14)),
          const SizedBox(width: 8),
          Text('$count sale${count == 1 ? '' : 's'}',
              style: TextStyle(color: Colors.grey.shade500, fontSize: 12)),
          const Spacer(),
          Text(kes(total), style: TextStyle(color: Colors.grey.shade700, fontWeight: FontWeight.w700, fontSize: 13)),
        ],
      ),
    );
  }
}

class _SaleTile extends StatelessWidget {
  final Order o;
  const _SaleTile(this.o);

  static Widget _badge(String text, Color bg, Color fg) => Padding(
        padding: const EdgeInsets.only(left: 6),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
          decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(6)),
          child: Text(text, style: TextStyle(fontSize: 9, fontWeight: FontWeight.w800, color: fg)),
        ),
      );

  static IconData _icon(String m) => switch (m) {
        'cash' => Icons.payments_outlined,
        'mpesa' || 'mpesa_cash' => Icons.phone_android,
        'credit' => Icons.credit_score_outlined,
        _ => Icons.receipt_long_outlined,
      };

  @override
  Widget build(BuildContext context) {
    final voided = o.isVoided;
    final accent = voided ? Colors.grey : AppColors.brand;
    final time = DateFormat('h:mm a').format(o.createdAt.toLocal());
    return Material(
      color: Colors.white,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: BorderSide(color: Colors.grey.shade200),
      ),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: () => context.push('/sales/${o.id}'),
        child: Padding(
          padding: const EdgeInsets.all(12),
          child: Row(
            children: [
              Container(
                width: 42,
                height: 42,
                decoration: BoxDecoration(color: accent.withValues(alpha: 0.12), shape: BoxShape.circle),
                child: Icon(_icon(o.paymentMethod), color: accent, size: 21),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(children: [
                      Flexible(
                        child: Text('#${o.orderNumber}',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(fontWeight: FontWeight.w700)),
                      ),
                      if (voided) _badge(o.status.toUpperCase(), const Color(0xFFFEE2E2), const Color(0xFFB91C1C)),
                      if (o.owesMoney)
                        _badge(o.amountPaid > 0 ? 'PART PAID' : 'OWES', const Color(0xFFFEF3C7), const Color(0xFFB45309)),
                      if (!voided && o.hasReturns) _badge('REFUND', const Color(0xFFE0E7FF), const Color(0xFF3730A3)),
                    ]),
                    const SizedBox(height: 3),
                    Text(
                      '$time · ${o.items.length} item${o.items.length == 1 ? '' : 's'}'
                      '${(o.creditCustomerName ?? '').isNotEmpty ? ' · ${o.creditCustomerName}' : ''}'
                      '${o.cashierName != null ? ' · ${o.cashierName}' : ''}',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(color: Colors.grey.shade600, fontSize: 12),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              Column(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  Text(
                    kes(o.total),
                    style: TextStyle(
                      fontWeight: FontWeight.w800,
                      decoration: voided ? TextDecoration.lineThrough : null,
                      color: voided ? Colors.grey : null,
                    ),
                  ),
                  const SizedBox(height: 4),
                  PaymentChip(o.paymentMethod),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class PaymentChip extends StatelessWidget {
  final String method;
  const PaymentChip(this.method, {super.key});

  @override
  Widget build(BuildContext context) {
    if (method == 'mpesa') return const MpesaLogo(height: 16);

    final label = switch (method) {
      'cash' => 'Cash',
      'credit' => 'Credit',
      'mpesa_cash' => 'M-Pesa + Cash',
      _ => method.isEmpty ? 'Other' : method,
    };
    final scheme = Theme.of(context).colorScheme;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
      decoration: BoxDecoration(
        color: scheme.surfaceContainerHighest,
        borderRadius: BorderRadius.circular(6),
      ),
      child: Text(label,
          style: TextStyle(fontSize: 11, color: scheme.onSurfaceVariant, fontWeight: FontWeight.w600)),
    );
  }
}
