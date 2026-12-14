import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/providers.dart';

/// Owner-only trail of who changed what (prices, stock, staff, settings, money).
class AuditLogScreen extends ConsumerStatefulWidget {
  const AuditLogScreen({super.key});

  @override
  ConsumerState<AuditLogScreen> createState() => _AuditLogScreenState();
}

class _Entry {
  final int id;
  final String action;
  final String who;
  final String? entityName;
  final Map<String, dynamic> details;
  final DateTime at;
  _Entry(this.id, this.action, this.who, this.entityName, this.details, this.at);
}

const _groups = <String, String>{
  '': 'Everything',
  'product.': 'Products',
  'stock.': 'Stock',
  'user.': 'Staff',
  'expense.': 'Expenses',
  'credit.': 'Credit',
  'shift.': 'Shifts',
  'order.': 'Sales',
  'org.': 'Business',
  'permissions.': 'Permissions',
  'branch.': 'Branches',
  'offer.': 'Offers',
  'customer.': 'Customers',
};

const _periods = <String, int>{'Today': 0, '7 days': 7, '30 days': 30, 'All time': -1};

const _titles = <String, String>{
  'product.created': 'Added a product',
  'product.updated': 'Edited a product',
  'product.deleted': 'Deleted a product',
  'product.price_changed': 'Changed a price',
  'product.bulk_imported': 'Imported products',
  'stock.adjusted': 'Adjusted stock',
  'stock.counted': 'Finished a stock take',
  'order.stock_mismatch': 'Sold more than in stock',
  'user.created': 'Added a staff member',
  'user.updated': 'Edited a staff member',
  'user.deleted': 'Removed a staff member',
  'user.locked_out': 'PIN locked after wrong tries',
  'user.pin_reset': 'PIN was reset',
  'auth.login_failed': 'Failed sign-in',
  'expense.created': 'Added an expense',
  'expense.updated': 'Edited an expense',
  'expense.deleted': 'Deleted an expense',
  'credit.payment_received': 'Received credit payment',
  'shift.closed': 'Closed a shift',
  'shift.float_set': 'Set opening float',
  'order.voided': 'Voided a sale',
  'order.returned': 'Refunded items',
  'order.edited': 'Edited a sale',
  'org.profile_changed': 'Changed business details',
  'permissions.changed': 'Changed role permissions',
  'branch.created': 'Added a branch',
  'branch.updated': 'Edited a branch',
  'branch.closed': 'Closed a branch',
  'branch.reopened': 'Reopened a branch',
  'branch.deleted': 'Deleted a branch',
  'offer.created': 'Added an offer',
  'offer.updated': 'Edited an offer',
  'offer.deleted': 'Deleted an offer',
  'customer.deleted': 'Deleted a customer',
};

String _title(String a) => _titles[a] ?? a.replaceAll('.', ' ').replaceAll('_', ' ');

String _pretty(String k) {
  final s = k.replaceAll('_', ' ');
  return s.isEmpty ? s : s[0].toUpperCase() + s.substring(1);
}

const _money = {'amount', 'refund', 'total', 'price', 'cost', 'closing_cash', 'opening_float', 'balance', 'credit_balance'};

String _num(num n) => n == n.roundToDouble() ? n.toInt().toString() : n.toStringAsFixed(2);

String _val(Object? v, [String key = '']) {
  if (v == null || v == '') return '—';
  if (v is bool) return v ? 'Yes' : 'No';
  if (v is num) return _money.contains(key) ? kes(v) : _num(v);
  if (v is List) return v.map((e) => _val(e, key)).join(', ');
  if (v is Map) {
    // {name: Shoes, qty: 2} reads as "Shoes (qty 2)"
    final name = v['name'];
    final rest = v.entries.where((e) => e.key != 'name' && e.key != 'product_id').map((e) => '${_pretty(e.key.toString()).toLowerCase()} ${_val(e.value, e.key.toString())}');
    return name != null ? '$name${rest.isEmpty ? '' : ' (${rest.join(', ')})'}' : rest.join(', ');
  }
  return v.toString();
}

class _AuditLogScreenState extends ConsumerState<AuditLogScreen> {
  static const _page = 50;
  final _items = <_Entry>[];
  String _group = '';
  String _period = '7 days';
  bool _loading = false;
  bool _more = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load(reset: true);
  }

  Future<void> _load({bool reset = false}) async {
    if (_loading) return;
    setState(() {
      _loading = true;
      _error = null;
      if (reset) {
        _items.clear();
        _more = true;
      }
    });
    try {
      final days = _periods[_period]!;
      final now = DateTime.now();
      final params = <String, dynamic>{
        'skip': _items.length,
        'limit': _page,
        if (_group.isNotEmpty) 'action': _group,
        if (days >= 0) 'date_from': DateTime(now.year, now.month, now.day).subtract(Duration(days: days)).toUtc().toIso8601String(),
      };
      final res = await ref.read(apiClientProvider).dio.get('/audit/', queryParameters: params);
      final list = (res.data as List).cast<Map<String, dynamic>>();
      _items.addAll([
        for (final j in list)
          _Entry(
            j['id'] as int,
            j['action'].toString(),
            (j['user_name'] ?? 'Someone').toString(),
            j['entity_name'] as String?,
            (j['details'] as Map?)?.cast<String, dynamic>() ?? const {},
            DateTime.parse(j['created_at'].toString().endsWith('Z') ? j['created_at'] : '${j['created_at']}Z').toLocal(),
          ),
      ]);
      _more = list.length == _page;
    } catch (e) {
      _error = apiError(e);
    }
    if (mounted) setState(() => _loading = false);
  }

  Widget _chips<T>(Iterable<MapEntry<String, T>> opts, String sel, void Function(String) pick) => SizedBox(
        height: 44,
        child: ListView(
          scrollDirection: Axis.horizontal,
          padding: const EdgeInsets.symmetric(horizontal: 12),
          children: [
            for (final o in opts)
              Padding(
                padding: const EdgeInsets.only(right: 8, top: 6, bottom: 6),
                child: ChoiceChip(
                  label: Text(o.key),
                  selected: o.key == sel,
                  onSelected: (_) {
                    pick(o.key);
                    _load(reset: true);
                  },
                ),
              ),
          ],
        ),
      );

  /// " · Phone 41.x.x.x": which app and address the change came from, when the server knows.
  String _from(_Entry e) {
    const names = {'phone': 'Phone', 'desktop': 'Desktop app', 'web': 'Web'};
    final src = names[e.details['source']] ?? '';
    final ip = (e.details['ip'] ?? '').toString();
    final label = [src, ip].where((x) => x.isNotEmpty).join(' ');
    return label.isEmpty ? '' : ' · $label';
  }

  List<Widget> _detailLines(_Entry e) {
    final out = <Widget>[];
    final changes = e.details['changes'];
    Widget line(String k, Object? from, Object? to) => Padding(
          padding: const EdgeInsets.only(top: 2),
          child: Text.rich(TextSpan(children: [
            TextSpan(text: '${_pretty(k)}: ', style: const TextStyle(fontWeight: FontWeight.w600)),
            TextSpan(text: _val(from, k), style: const TextStyle(color: Colors.grey, decoration: TextDecoration.lineThrough)),
            const TextSpan(text: '  →  '),
            TextSpan(text: _val(to, k), style: const TextStyle(fontWeight: FontWeight.w600)),
          ]), style: const TextStyle(fontSize: 13)),
        );
    void pairs(Map m) {
      m.forEach((k, v) {
        if (v is List && v.length == 2) {
          out.add(line(k.toString(), v[0], v[1]));
        } else {
          out.add(Padding(
            padding: const EdgeInsets.only(top: 2),
            child: Text('${_pretty(k.toString())}: ${_val(v, k.toString())}', style: const TextStyle(fontSize: 13)),
          ));
        }
      });
    }

    if (changes is Map) pairs(changes);
    final rest = Map<String, dynamic>.from(e.details)..remove('changes')..remove('source')..remove('ip');
    // before/after blocks (profile, permissions) show as plain pairs
    if (rest.isNotEmpty) pairs(rest);
    return out;
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Audit log')),
      body: Column(
        children: [
          _chips(_groups.values.map((g) => MapEntry(g, 0)), _groups[_group]!, (label) {
            _group = _groups.entries.firstWhere((e) => e.value == label).key;
          }),
          _chips(_periods.entries.map((e) => MapEntry(e.key, e.value)), _period, (p) => _period = p),
          const Divider(height: 1),
          Expanded(
            child: _items.isEmpty
                ? Center(
                    child: _loading
                        ? const CircularProgressIndicator()
                        : Padding(
                            padding: const EdgeInsets.all(24),
                            child: Text(
                              _error ?? 'Nothing recorded for this filter yet.',
                              textAlign: TextAlign.center,
                              style: TextStyle(color: _error != null ? Colors.red : Colors.grey),
                            ),
                          ),
                  )
                : RefreshIndicator(
                    onRefresh: () => _load(reset: true),
                    child: ListView.separated(
                      itemCount: _items.length + 1,
                      separatorBuilder: (_, __) => const Divider(height: 1),
                      itemBuilder: (_, i) {
                        if (i == _items.length) {
                          if (!_more) return const SizedBox(height: 24);
                          return Padding(
                            padding: const EdgeInsets.all(12),
                            child: Center(
                              child: _loading
                                  ? const CircularProgressIndicator()
                                  : TextButton(onPressed: _load, child: const Text('Load more')),
                            ),
                          );
                        }
                        final e = _items[i];
                        final lines = _detailLines(e);
                        return Padding(
                          padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Row(children: [
                                Expanded(
                                  child: Text(
                                    e.entityName == null || e.entityName!.isEmpty ? _title(e.action) : '${_title(e.action)} · ${e.entityName}',
                                    style: const TextStyle(fontWeight: FontWeight.bold),
                                  ),
                                ),
                              ]),
                              const SizedBox(height: 2),
                              Text('${e.who} · ${dateTimeShort(e.at)}${_from(e)}', style: const TextStyle(color: Colors.grey, fontSize: 12)),
                              ...lines,
                            ],
                          ),
                        );
                      },
                    ),
                  ),
          ),
        ],
      ),
    );
  }
}
