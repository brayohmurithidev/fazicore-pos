import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api_client.dart';
import '../../core/providers.dart';
import '../products/products_repository.dart';
import 'promotion.dart';
import 'promotions_repository.dart';

/// Every offer, including switched-off and expired ones (the till only gets the live ones).
final allOffersProvider = FutureProvider.autoDispose<List<Promotion>>((ref) async {
  final res = await ref.read(apiClientProvider).dio.get('/promotions/');
  return (res.data as List).map((e) => Promotion.fromJson(e as Map<String, dynamic>)).toList();
});

const _typeLabels = {
  'percent_off': 'Percent off',
  'amount_off': 'Amount off each',
  'buy_x_get_y': 'Buy X get Y free',
  'bundle_price': 'Bundle price',
  'spend_discount': 'Spend X, get % off',
};
const _dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

class OffersScreen extends ConsumerWidget {
  const OffersScreen({super.key});

  Future<void> _refresh(WidgetRef ref) async {
    ref.invalidate(allOffersProvider);
    ref.read(promotionsProvider.notifier).refresh(); // keep the till's copy current
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final async = ref.watch(allOffersProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Offers')),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () async {
          final saved = await Navigator.of(context)
              .push<bool>(MaterialPageRoute(builder: (_) => const OfferFormScreen()));
          if (saved == true) _refresh(ref);
        },
        icon: const Icon(Icons.add),
        label: const Text('Add offer'),
      ),
      body: RefreshIndicator(
        onRefresh: () async {
          ref.invalidate(allOffersProvider);
          await ref.read(allOffersProvider.future);
        },
        child: async.when(
          loading: () => const Center(child: CircularProgressIndicator()),
          error: (e, _) => ListView(children: [
            const SizedBox(height: 120),
            Center(
              child: Text(isNoConnectionText(e), textAlign: TextAlign.center, style: const TextStyle(color: Colors.grey)),
            ),
          ]),
          data: (items) => items.isEmpty
              ? ListView(children: const [
                  SizedBox(height: 120),
                  Padding(
                    padding: EdgeInsets.all(32),
                    child: Text(
                      'No offers yet. Add one, for example "Buy 2 get 1 free" or "10% off drinks after 5pm". The till applies them by itself.',
                      textAlign: TextAlign.center,
                      style: TextStyle(color: Colors.grey),
                    ),
                  ),
                ])
              : ListView.separated(
                  padding: const EdgeInsets.fromLTRB(16, 16, 16, 88),
                  itemCount: items.length,
                  separatorBuilder: (_, __) => const SizedBox(height: 8),
                  itemBuilder: (_, i) {
                    final p = items[i];
                    return Card(
                      margin: EdgeInsets.zero,
                      child: ListTile(
                        onTap: () async {
                          final saved = await Navigator.of(context).push<bool>(
                              MaterialPageRoute(builder: (_) => OfferFormScreen(offer: p)));
                          if (saved == true) _refresh(ref);
                        },
                        title: Text(p.name),
                        subtitle: Text([
                          describePromotion(p),
                          if (p.days.isNotEmpty) p.days.map((d) => _dayNames[d]).join(' '),
                          if (p.startTime != null) '${p.startTime}-${p.endTime}',
                        ].join(' · ')),
                        trailing: Switch(
                          value: p.isActive,
                          onChanged: (v) async {
                            try {
                              await ref
                                  .read(apiClientProvider)
                                  .dio
                                  .put('/promotions/${p.id}', data: {..._body(p), 'is_active': v});
                              _refresh(ref);
                            } catch (e) {
                              if (context.mounted) {
                                ScaffoldMessenger.of(context)
                                    .showSnackBar(SnackBar(content: Text(apiError(e))));
                              }
                            }
                          },
                        ),
                      ),
                    );
                  },
                ),
        ),
      ),
    );
  }
}

String isNoConnectionText(Object e) => apiError(e);

Map<String, dynamic> _body(Promotion p) => {
      'name': p.name,
      'type': p.type,
      'scope': p.scope,
      'category_ids': p.categoryIds,
      'product_ids': p.productIds,
      'value': p.value,
      'buy_qty': p.buyQty,
      'get_qty': p.getQty,
      'min_spend': p.minSpend,
      'starts_on': p.startsOn,
      'ends_on': p.endsOn,
      'days': p.days,
      'start_time': p.startTime,
      'end_time': p.endTime,
      'is_active': p.isActive,
    };

class OfferFormScreen extends ConsumerStatefulWidget {
  final Promotion? offer;
  const OfferFormScreen({super.key, this.offer});

  @override
  ConsumerState<OfferFormScreen> createState() => _OfferFormScreenState();
}

class _OfferFormScreenState extends ConsumerState<OfferFormScreen> {
  final _name = TextEditingController();
  final _value = TextEditingController();
  final _buy = TextEditingController();
  final _get = TextEditingController();
  final _minSpend = TextEditingController();
  String _type = 'percent_off';
  String _scope = 'all';
  Set<int> _cats = {};
  Map<int, String> _products = {}; // id -> name
  Set<int> _days = {};
  DateTime? _from, _to;
  TimeOfDay? _t1, _t2;
  bool _active = true;
  bool _saving = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    final o = widget.offer;
    if (o == null) return;
    _name.text = o.name;
    _type = o.type;
    _scope = o.scope;
    _cats = o.categoryIds.toSet();
    _products = {for (final id in o.productIds) id: 'Product #$id'};
    _days = o.days.toSet();
    _active = o.isActive;
    String n(num v) => v == v.roundToDouble() ? v.toInt().toString() : v.toString();
    if (o.value > 0) _value.text = n(o.value);
    if (o.buyQty != null) _buy.text = '${o.buyQty}';
    if (o.getQty != null) _get.text = '${o.getQty}';
    if (o.minSpend != null) _minSpend.text = n(o.minSpend!);
    _from = o.startsOn == null ? null : DateTime.tryParse(o.startsOn!);
    _to = o.endsOn == null ? null : DateTime.tryParse(o.endsOn!);
    TimeOfDay? t(String? s) {
      if (s == null) return null;
      final p = s.split(':');
      return TimeOfDay(hour: int.parse(p[0]), minute: int.parse(p[1]));
    }
    _t1 = t(o.startTime);
    _t2 = t(o.endTime);
  }

  @override
  void dispose() {
    for (final c in [_name, _value, _buy, _get, _minSpend]) {
      c.dispose();
    }
    super.dispose();
  }

  String _d(DateTime d) =>
      '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';
  String _t(TimeOfDay t) => '${t.hour.toString().padLeft(2, '0')}:${t.minute.toString().padLeft(2, '0')}';

  Future<void> _save() async {
    setState(() {
      _saving = true;
      _error = null;
    });
    final nav = Navigator.of(context);
    final body = {
      'name': _name.text.trim(),
      'type': _type,
      'scope': _type == 'spend_discount' ? 'all' : _scope,
      'category_ids': _scope == 'category' ? _cats.toList() : <int>[],
      'product_ids': _scope == 'product' ? _products.keys.toList() : <int>[],
      'value': double.tryParse(_value.text.trim()) ?? 0,
      'buy_qty': int.tryParse(_buy.text.trim()),
      'get_qty': int.tryParse(_get.text.trim()),
      'min_spend': double.tryParse(_minSpend.text.trim()),
      'starts_on': _from == null ? null : _d(_from!),
      'ends_on': _to == null ? null : _d(_to!),
      'days': _days.toList()..sort(),
      'start_time': _t1 == null ? null : _t(_t1!),
      'end_time': _t2 == null ? null : _t(_t2!),
      'is_active': _active,
    };
    try {
      final api = ref.read(apiClientProvider).dio;
      if (widget.offer == null) {
        await api.post('/promotions/', data: body);
      } else {
        await api.put('/promotions/${widget.offer!.id}', data: body);
      }
      nav.pop(true);
    } catch (e) {
      if (mounted) {
        setState(() {
          _saving = false;
          _error = apiError(e);
        });
      }
    }
  }

  Future<void> _delete() async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (_) => AlertDialog(
        title: const Text('Delete this offer?'),
        content: const Text('The till stops applying it. Past sales are not changed.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('Delete')),
        ],
      ),
    );
    if (ok != true) return;
    final nav = Navigator.of(context);
    try {
      await ref.read(apiClientProvider).dio.delete('/promotions/${widget.offer!.id}');
      nav.pop(true);
    } catch (e) {
      if (mounted) setState(() => _error = apiError(e));
    }
  }

  Future<void> _pickProducts() async {
    final picked = await showDialog<Map<int, String>>(
      context: context,
      builder: (_) => _ProductPicker(initial: _products),
    );
    if (picked != null) setState(() => _products = picked);
  }

  @override
  Widget build(BuildContext context) {
    final cats = ref.watch(categoriesProvider).valueOrNull ?? const <Category>[];
    Widget field(TextEditingController c, String label, {bool number = true}) => Padding(
          padding: const EdgeInsets.only(bottom: 12),
          child: TextField(
            controller: c,
            keyboardType: number ? const TextInputType.numberWithOptions(decimal: true) : null,
            decoration: InputDecoration(labelText: label, border: const OutlineInputBorder(), isDense: true),
          ),
        );
    Widget dateTile(String label, DateTime? v, void Function(DateTime?) set) => ListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(v == null ? '$label: any time' : '$label: ${v.day}/${v.month}/${v.year}'),
          trailing: v == null
              ? const Icon(Icons.edit_calendar_outlined)
              : IconButton(icon: const Icon(Icons.clear), onPressed: () => setState(() => set(null))),
          onTap: () async {
            final d = await showDatePicker(
                context: context,
                initialDate: v ?? DateTime.now(),
                firstDate: DateTime(2020),
                lastDate: DateTime(2100));
            if (d != null) setState(() => set(d));
          },
        );
    Widget timeTile(String label, TimeOfDay? v, void Function(TimeOfDay?) set) => ListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(v == null ? '$label: all day' : '$label: ${_t(v)}'),
          trailing: v == null
              ? const Icon(Icons.access_time)
              : IconButton(icon: const Icon(Icons.clear), onPressed: () => setState(() => set(null))),
          onTap: () async {
            final t = await showTimePicker(context: context, initialTime: v ?? TimeOfDay.now());
            if (t != null) setState(() => set(t));
          },
        );
    return Scaffold(
      appBar: AppBar(
        title: Text(widget.offer == null ? 'Add offer' : 'Edit offer'),
        actions: [if (widget.offer != null) IconButton(icon: const Icon(Icons.delete_outline), onPressed: _delete)],
      ),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          field(_name, 'Offer name', number: false),
          const Text('What kind of offer?', style: TextStyle(fontWeight: FontWeight.w600)),
          Wrap(spacing: 8, children: [
            for (final e in _typeLabels.entries)
              ChoiceChip(label: Text(e.value), selected: _type == e.key, onSelected: (_) => setState(() => _type = e.key)),
          ]),
          const SizedBox(height: 12),
          if (_type == 'percent_off' || _type == 'spend_discount') field(_value, 'Percent off (1-100)'),
          if (_type == 'amount_off') field(_value, 'KES off each item'),
          if (_type == 'bundle_price') ...[field(_buy, 'How many items in the bundle'), field(_value, 'Bundle price (KES)')],
          if (_type == 'buy_x_get_y') ...[field(_buy, 'Buy how many'), field(_get, 'Get how many free')],
          if (_type == 'spend_discount') field(_minSpend, 'Customer must spend (KES)'),
          if (_type != 'spend_discount') ...[
            const Text('Which items?', style: TextStyle(fontWeight: FontWeight.w600)),
            Wrap(spacing: 8, children: [
              for (final s in const [('all', 'Everything'), ('category', 'Categories'), ('product', 'Chosen products')])
                ChoiceChip(label: Text(s.$2), selected: _scope == s.$1, onSelected: (_) => setState(() => _scope = s.$1)),
            ]),
            if (_scope == 'category')
              Wrap(spacing: 8, children: [
                for (final c in cats)
                  FilterChip(
                    label: Text(c.name),
                    selected: _cats.contains(c.id),
                    onSelected: (v) => setState(() => v ? _cats.add(c.id) : _cats.remove(c.id)),
                  ),
              ]),
            if (_scope == 'product') ...[
              Wrap(spacing: 8, children: [
                for (final e in _products.entries)
                  InputChip(label: Text(e.value), onDeleted: () => setState(() => _products.remove(e.key))),
              ]),
              TextButton.icon(onPressed: _pickProducts, icon: const Icon(Icons.add), label: const Text('Choose products')),
            ],
            const SizedBox(height: 12),
          ],
          const Text('When?', style: TextStyle(fontWeight: FontWeight.w600)),
          Wrap(spacing: 6, children: [
            for (var d = 0; d < 7; d++)
              FilterChip(
                label: Text(_dayNames[d]),
                selected: _days.contains(d),
                onSelected: (v) => setState(() => v ? _days.add(d) : _days.remove(d)),
              ),
          ]),
          const Text('No day chosen means every day.', style: TextStyle(color: Colors.grey, fontSize: 12)),
          dateTile('Starts', _from, (v) => _from = v),
          dateTile('Ends', _to, (v) => _to = v),
          timeTile('From', _t1, (v) => _t1 = v),
          timeTile('Until', _t2, (v) => _t2 = v),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('Offer is on'),
            value: _active,
            onChanged: (v) => setState(() => _active = v),
          ),
          if (_error != null)
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Text(_error!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
            ),
          const SizedBox(height: 16),
          FilledButton(
            style: FilledButton.styleFrom(padding: const EdgeInsets.symmetric(vertical: 16)),
            onPressed: _saving ? null : _save,
            child: _saving
                ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
                : const Text('Save offer'),
          ),
        ],
      ),
    );
  }
}

class _ProductPicker extends ConsumerStatefulWidget {
  final Map<int, String> initial;
  const _ProductPicker({required this.initial});

  @override
  ConsumerState<_ProductPicker> createState() => _ProductPickerState();
}

class _ProductPickerState extends ConsumerState<_ProductPicker> {
  late final Map<int, String> _picked = {...widget.initial};
  String _q = '';

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('Choose products'),
      content: SizedBox(
        width: double.maxFinite,
        height: 420,
        child: Column(children: [
          TextField(
            onChanged: (v) => setState(() => _q = v.trim()),
            decoration: const InputDecoration(hintText: 'Search', prefixIcon: Icon(Icons.search), isDense: true),
          ),
          Expanded(
            child: FutureBuilder<List<Product>>(
              key: ValueKey(_q),
              future: ref.read(apiClientProvider).dio.get('/products/', queryParameters: {
                if (_q.isNotEmpty) 'q': _q,
                'limit': 50,
                'parents_only': true,
              }).then((r) => (r.data as List).map((e) => Product.fromJson(e as Map<String, dynamic>)).toList()),
              builder: (_, snap) {
                if (!snap.hasData) return const Center(child: CircularProgressIndicator());
                return ListView(children: [
                  for (final p in snap.data!)
                    CheckboxListTile(
                      dense: true,
                      title: Text(p.name),
                      value: _picked.containsKey(p.id),
                      onChanged: (v) => setState(() => v == true ? _picked[p.id] = p.name : _picked.remove(p.id)),
                    ),
                ]);
              },
            ),
          ),
        ]),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
        FilledButton(onPressed: () => Navigator.pop(context, _picked), child: const Text('Done')),
      ],
    );
  }
}
