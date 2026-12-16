import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api_client.dart';
import '../../core/db/app_database.dart';
import '../../core/format.dart';
import '../../core/providers.dart';
import '../../core/features.dart';
import '../../core/theme.dart';
import '../../core/widgets/app_select.dart';
import '../auth/auth_controller.dart';
import '../manage/plan_provider.dart';
import '../loyalty/loyalty_repository.dart';
import '../printing/printer_service.dart';
import '../printing/receipt.dart';
import '../sync/connectivity.dart';
import '../sync/sync_engine.dart';
import 'cart_controller.dart';
import 'catalog_providers.dart';
import 'stk_service.dart';
import 'success_screen.dart';
import '../../core/qty.dart';
import '../branch/active_branch.dart';
import '../settings/phone_settings.dart';
import '../manage/manage_repository.dart';

enum PayMethod { cash, mpesa, credit }

class CheckoutScreen extends ConsumerStatefulWidget {
  const CheckoutScreen({super.key});

  @override
  ConsumerState<CheckoutScreen> createState() => _CheckoutScreenState();
}

class _CheckoutScreenState extends ConsumerState<CheckoutScreen> {
  late final num _baseTotal = ref.read(cartProvider).total;
  int _redeemPts = 0; // loyalty points being used on this sale
  int _redeemKes = 0; // what those points take off the bill
  num get _total => (_baseTotal - _redeemKes).clamp(0, double.infinity);
  int _tab = 0; // 0 = cash, 1 = non-cash

  // Cash entry
  String _cash = '';
  // Non-cash
  PayMethod _nonCash = PayMethod.mpesa;
  final _refController = TextEditingController(); // mpesa reference code
  final _phone         = TextEditingController(); // mpesa stk phone
  final _mpesaCash     = TextEditingController(); // optional cash split
  LocalCustomer? _customer;

  bool _saving  = false;
  bool _stkBusy = false;
  String? _stkMsg;
  String? _error;

  @override
  void dispose() {
    _refController.dispose();
    _phone.dispose();
    _mpesaCash.dispose();
    super.dispose();
  }

  num get _mpesaCashNum => num.tryParse(_mpesaCash.text.trim()) ?? 0;
  num get _cashNum  => num.tryParse(_cash) ?? 0;
  num get _change   => (_cashNum - _total).clamp(0, double.infinity);

  void _key(String k) {
    setState(() {
      _error = null;
      if (k == '000') {
        if (_cash.isNotEmpty) _cash += '000';
      } else {
        _cash = _cash + k;
      }
      _cash = _cash.replaceFirst(RegExp(r'^0+'), '');
      if (_cash.length > 9) _cash = _cash.substring(0, 9);
    });
  }

  void _backspace() => setState(() {
    if (_cash.isNotEmpty) _cash = _cash.substring(0, _cash.length - 1);
  });

  @override
  Widget build(BuildContext context) {
    final cfg = ref.watch(phoneSettingsProvider);
    final creditOn = cfg.credit && planAllows(ref, Feat.creditSystem);
    final nonCashOn = cfg.mpesa || creditOn;
    // Keep the screen on a method that is switched on.
    if (_tab == 0 && !cfg.cash && nonCashOn) _tab = 1;
    if (_tab == 1 && !nonCashOn && cfg.cash) _tab = 0;
    if (_nonCash == PayMethod.mpesa && !cfg.mpesa && creditOn) _nonCash = PayMethod.credit;
    if (_nonCash == PayMethod.credit && !creditOn && cfg.mpesa) _nonCash = PayMethod.mpesa;
    return Scaffold(
      appBar: AppBar(title: const Text('Payment')),
      body: Column(
        children: [
          _totalBar(),
          _loyaltyBar(),
          _tabs(),
          Expanded(child: _tab == 0 ? _cashTab() : _nonCashTab()),
        ],
      ),
    );
  }

  // ── Loyalty: works on every sale, whatever the payment method ────────────
  Widget _loyaltyBar() {
    final loy = ref.watch(loyaltySettingsProvider).valueOrNull;
    if (loy == null || !loy.enabled) return const SizedBox.shrink();
    final c = _customer;
    final online = ref.watch(isOnlineProvider);
    if (c == null) {
      return Container(
        color: Colors.white,
        width: double.infinity,
        padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
        child: OutlinedButton.icon(
          onPressed: _pickLoyaltyCustomer,
          icon: const Icon(Icons.card_giftcard_outlined, size: 18),
          label: const Text('Loyalty card? Add customer by phone number'),
        ),
      );
    }
    final earned = (_total * loy.pointsPerKes).floor();
    final maxPts = c.loyaltyPoints < (_baseTotal / loy.kesPerPoint).floor() ? c.loyaltyPoints : (_baseTotal / loy.kesPerPoint).floor();
    final canRedeem = online && maxPts >= loy.minRedeemPoints && maxPts > 0;
    return Container(
      color: Colors.white,
      padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
      child: Container(
        padding: const EdgeInsets.fromLTRB(12, 8, 4, 8),
        decoration: BoxDecoration(color: const Color(0xFFFFF7E8), borderRadius: BorderRadius.circular(12)),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(children: [
              const Icon(Icons.card_giftcard_outlined, size: 20, color: AppColors.brand),
              const SizedBox(width: 8),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(c.name, style: const TextStyle(fontWeight: FontWeight.w600)),
                  Text('${c.loyaltyPoints} points  ·  earns $earned on this sale',
                      style: const TextStyle(fontSize: 12, color: Colors.black54)),
                ]),
              ),
              IconButton(
                tooltip: 'Remove customer',
                icon: const Icon(Icons.close, size: 20),
                onPressed: () => setState(() { _customer = null; _redeemPts = 0; _redeemKes = 0; }),
              ),
            ]),
            if (canRedeem)
              Padding(
                padding: const EdgeInsets.only(right: 8),
                child: Row(children: [
                  Expanded(
                    child: Text(
                      _redeemPts > 0
                          ? 'Using $_redeemPts points: KES $_redeemKes off'
                          : 'Use $maxPts points: KES ${(maxPts * loy.kesPerPoint).floor()} off',
                      style: const TextStyle(fontSize: 13),
                    ),
                  ),
                  Switch(
                    value: _redeemPts > 0,
                    onChanged: (on) => setState(() {
                      _redeemPts = on ? maxPts : 0;
                      _redeemKes = on ? (maxPts * loy.kesPerPoint).floor() : 0;
                      _cash = '';
                    }),
                  ),
                ]),
              ),
          ],
        ),
      ),
    );
  }

  /// Find the customer by phone number (like asking for the loyalty card), or add them on the spot.
  Future<void> _pickLoyaltyCustomer() async {
    final all = ref.read(cachedCustomersProvider).valueOrNull ?? const <LocalCustomer>[];
    final picked = await showModalBottomSheet<LocalCustomer?>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (ctx) {
        var q = '';
        return StatefulBuilder(builder: (ctx, setSheet) {
          final digits = q.replaceAll(RegExp(r'\D'), '');
          final list = digits.length < 3
              ? <LocalCustomer>[]
              : all.where((c) => (c.phone ?? '').replaceAll(RegExp(r'\D'), '').contains(digits)).take(8).toList();
          return Padding(
            padding: EdgeInsets.only(bottom: MediaQuery.of(ctx).viewInsets.bottom),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 16, 16, 8),
                  child: TextField(
                    autofocus: true,
                    keyboardType: TextInputType.phone,
                    onChanged: (v) => setSheet(() => q = v),
                    decoration: const InputDecoration(
                      labelText: 'Customer phone number',
                      prefixIcon: Icon(Icons.phone_outlined),
                      border: OutlineInputBorder(),
                      isDense: true,
                    ),
                  ),
                ),
                for (final c in list)
                  ListTile(
                    leading: const CircleAvatar(child: Icon(Icons.person_outline)),
                    title: Text(c.name),
                    subtitle: Text('${c.phone ?? ''}  ·  ${c.loyaltyPoints} points'),
                    onTap: () => Navigator.pop(ctx, c),
                  ),
                if (digits.length >= 3 && list.isEmpty)
                  const Padding(
                    padding: EdgeInsets.symmetric(vertical: 12),
                    child: Text('No customer with that number yet', style: TextStyle(color: Colors.grey)),
                  ),
                ListTile(
                  leading: const Icon(Icons.person_add_alt_1_outlined, color: AppColors.brand),
                  title: const Text('New customer'),
                  onTap: () => Navigator.pop(ctx, null),
                ),
                const SizedBox(height: 8),
              ],
            ),
          );
        });
      },
    );
    if (!mounted) return;
    if (picked != null) {
      setState(() {
        _customer = picked;
        _redeemPts = 0;
        _redeemKes = 0;
        if ((picked.phone ?? '').isNotEmpty && _phone.text.isEmpty) _phone.text = picked.phone!;
      });
    } else {
      await _addCustomer();
    }
  }

  Widget _totalBar() => Container(
    color: Colors.white,
    padding: const EdgeInsets.fromLTRB(16, 4, 16, 16),
    child: Row(
      children: [
        const Text('Total bill', style: TextStyle(color: Colors.grey, fontSize: 15)),
        const Spacer(),
        Text(kes(_total),
            style: const TextStyle(fontSize: 24, fontWeight: FontWeight.bold, color: AppColors.brand)),
      ],
    ),
  );

  Widget _tabs() => Container(
    color: Colors.white,
    child: Row(children: [
      if (ref.watch(phoneSettingsProvider).cash) _tabBtn('Cash', 0),
      if (ref.watch(phoneSettingsProvider).mpesa ||
          (ref.watch(phoneSettingsProvider).credit && planAllows(ref, Feat.creditSystem)))
        _tabBtn('Non-cash', 1),
    ]),
  );

  Widget _tabBtn(String label, int i) {
    final sel = _tab == i;
    return Expanded(
      child: InkWell(
        onTap: () => setState(() { _tab = i; _error = null; }),
        child: Container(
          padding: const EdgeInsets.symmetric(vertical: 14),
          decoration: BoxDecoration(
            border: Border(
              bottom: BorderSide(
                color: sel ? AppColors.brand : Colors.transparent,
                width: 2,
              ),
            ),
          ),
          alignment: Alignment.center,
          child: Text(label,
              style: TextStyle(
                fontWeight: FontWeight.bold,
                fontSize: 16,
                color: sel ? AppColors.ink : Colors.grey)),
        ),
      ),
    );
  }

  // ── Cash ──────────────────────────────────────────────────────────────────
  Widget _cashTab() {
    return Column(
      children: [
        Expanded(
          child: ListView(
            padding: const EdgeInsets.fromLTRB(16, 16, 16, 8),
            children: [
              Container(
                padding: const EdgeInsets.symmetric(vertical: 20, horizontal: 16),
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(16),
                  border: Border.all(color: Colors.black12),
                ),
                child: Column(
                  children: [
                    const Text('Cash received', style: TextStyle(color: Colors.grey)),
                    const SizedBox(height: 4),
                    Text(_cash.isEmpty ? kes(0) : kes(_cashNum),
                        style: const TextStyle(fontSize: 38, fontWeight: FontWeight.bold, color: AppColors.ink)),
                    const Divider(height: 28),
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Text(_cashNum > 0 && _cashNum < _total ? 'Still to pay' : 'Change',
                            style: const TextStyle(color: Colors.grey, fontSize: 16)),
                        Text(
                          _cashNum >= _total && _cashNum > 0
                              ? kes(_change)
                              : _cashNum > 0
                                  ? kes(_total - _cashNum)
                                  : '-',
                          style: TextStyle(
                            fontSize: 22,
                            fontWeight: FontWeight.bold,
                            color: _cashNum > 0 && _cashNum < _total ? Colors.red.shade700 : Colors.green.shade700,
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 12),
              Row(
                children: [
                  Expanded(
                    child: OutlinedButton(
                      style: OutlinedButton.styleFrom(padding: const EdgeInsets.symmetric(vertical: 14)),
                      onPressed: () => setState(() => _cash = _total.toStringAsFixed(0)),
                      child: const Text('Exact'),
                    ),
                  ),
                  for (final amt in _quickCash()) ...[
                    const SizedBox(width: 8),
                    Expanded(
                      child: OutlinedButton(
                        style: OutlinedButton.styleFrom(padding: const EdgeInsets.symmetric(vertical: 14)),
                        onPressed: () => setState(() => _cash = amt.toString()),
                        child: FittedBox(child: Text(kes(amt))),
                      ),
                    ),
                  ],
                ],
              ),
              if (_error != null)
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: Text(_error!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
                ),
            ],
          ),
        ),
        _Keypad(onKey: _key, onBackspace: _backspace),
        _confirmBar(label: 'Complete sale', onPressed: _saving ? null : _completeCash),
      ],
    );
  }

  /// Round amounts a customer is likely to hand over (e.g. 800 -> 1,000 and 2,000), above the total.
  List<int> _quickCash() {
    final total = _total.ceil();
    final out = <int>[];
    for (final step in [50, 100, 500, 1000, 5000]) {
      final v = ((total / step).ceil()) * step;
      if (v > total && !out.contains(v)) out.add(v);
    }
    out.sort();
    return out.take(3).toList();
  }

  void _completeCash() {
    final paid = _cash.isEmpty ? _total : _cashNum;
    if (paid < _total) {
      setState(() => _error = 'Cash received is less than the total');
      return;
    }
    _complete(
      method: 'cash',
      amountPaid: paid,
      change: (paid - _total).clamp(0, double.infinity),
      cashAmount: _total,
    );
  }

  // ── Non-cash ──────────────────────────────────────────────────────────────
  Widget _nonCashTab() {
    return Column(
      children: [
        _methodChipBar(),
        Expanded(
          child: ListView(
            padding: const EdgeInsets.fromLTRB(16, 16, 16, 8),
            children: [
              ..._nonCashFields(),
              if (_error != null)
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: Text(_error!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
                ),
            ],
          ),
        ),
        _confirmBar(label: 'Complete sale', onPressed: _saving ? null : _completeNonCash),
      ],
    );
  }

  Widget _methodChipBar() {
    final methods = <_MethodDef>[
      if (ref.watch(phoneSettingsProvider).mpesa)
        const _MethodDef(PayMethod.mpesa,  'M-Pesa', Icon(Icons.mobile_friendly, size: 18, color: Color(0xFF00A550))),
      if (ref.watch(phoneSettingsProvider).credit && planAllows(ref, Feat.creditSystem))
        const _MethodDef(PayMethod.credit, 'Credit', Icon(Icons.receipt_long, size: 18, color: Colors.grey)),
    ];
    return Container(
      color: Colors.white,
      child: Column(
        children: [
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
            child: Row(
              children: methods
                  .map((m) => Padding(
                        padding: const EdgeInsets.only(right: 8),
                        child: _methodChip(m),
                      ))
                  .toList(),
            ),
          ),
          const Divider(height: 1),
        ],
      ),
    );
  }

  Widget _methodChip(_MethodDef m) {
    final sel = _nonCash == m.method;
    return GestureDetector(
      onTap: () => setState(() { _nonCash = m.method; _error = null; }),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 150),
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 9),
        decoration: BoxDecoration(
          color: sel ? AppColors.brand : const Color(0xFFF3F4F6),
          borderRadius: BorderRadius.circular(24),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            IconTheme(
              data: IconThemeData(color: sel ? Colors.white : null, size: 18),
              child: m.icon,
            ),
            const SizedBox(width: 7),
            Text(
              m.label,
              style: TextStyle(
                fontSize: 13,
                fontWeight: FontWeight.w600,
                color: sel ? Colors.white : const Color(0xFF374151),
              ),
            ),
          ],
        ),
      ),
    );
  }

  List<Widget> _nonCashFields() {
    switch (_nonCash) {
      case PayMethod.mpesa:  return _mpesaFields();
      case PayMethod.credit: return [_customerPicker(optional: false)];
      default:               return [];
    }
  }

  // ── M-Pesa fields ─────────────────────────────────────────────────────────
  List<Widget> _mpesaFields() {
    final cash       = _mpesaCashNum;
    final mpesaPortion = (cash > 0 && cash < _total) ? _total - cash : _total;
    final online     = ref.watch(isOnlineProvider);
    return [
      if (ref.watch(loyaltySettingsProvider).valueOrNull?.enabled != true) ...[
        _customerPicker(optional: true),
        const SizedBox(height: 12),
      ],
      _phoneField(),
      if (ref.watch(phoneSettingsProvider).split) _textField(_mpesaCash, 'Part paid in cash (optional)', number: true),
      if (cash > 0 && cash < _total)
        Padding(
          padding: const EdgeInsets.only(bottom: 12),
          child: Text('M-Pesa portion: ${kes(mpesaPortion)}',
              style: const TextStyle(color: AppColors.brand, fontWeight: FontWeight.w600)),
        ),
      if (planAllows(ref, Feat.mpesaStk)) ...[
        SizedBox(
          width: double.infinity,
          child: OutlinedButton.icon(
            icon: _stkBusy
                ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
                : const Icon(Icons.smartphone),
            label: Text(_stkBusy ? 'Waiting for payment…' : 'Push STK to phone'),
            onPressed: (online && !_stkBusy && !_saving) ? _pushStk : null,
          ),
        ),
        if (!online)
          const Padding(
            padding: EdgeInsets.only(top: 6),
            child: Text('STK needs internet. Enter the M-Pesa code manually below while offline.',
                style: TextStyle(color: Colors.grey, fontSize: 12)),
          ),
      ],
      if (_stkMsg != null)
        Padding(
          padding: const EdgeInsets.only(top: 6),
          child: Text(_stkMsg!, style: const TextStyle(color: AppColors.brand, fontSize: 13)),
        ),
      const SizedBox(height: 8),
      _textField(_refController, 'Or type the M-Pesa code (from the SMS)'),
    ];
  }

  Future<void> _pushStk() async {
    final normalized = normalizeKEPhone(_phone.text.trim());
    if (!normalized.startsWith('254') || normalized.length != 12) {
      setState(() => _error = 'Enter a valid Kenyan number, e.g. 0712 345 678');
      return;
    }
    final split = _mpesaSplit();
    if (split.mpesa < 1) {
      setState(() => _error = 'Amount must be at least KES 1');
      return;
    }
    setState(() { _stkBusy = true; _stkMsg = 'Prompt sent — ask the customer to enter their M-Pesa PIN'; _error = null; });
    try {
      final result = await pushStkAndWait(
        ref.read(apiClientProvider),
        phone: normalized,
        amount: split.mpesa.toInt(),
        orderRef: 'POS${DateTime.now().millisecondsSinceEpoch % 100000000}',
      );
      if (!mounted) return;
      if (result.success) {
        if (result.receipt != null) _refController.text = result.receipt!;
        await _complete(
          method: split.method,
          amountPaid: _total,
          change: 0,
          cashAmount: split.cash,
          mpesaAmount: split.mpesa,
        );
      } else {
        setState(() { _stkBusy = false; _stkMsg = null; _error = result.message; });
      }
    } catch (e) {
      if (mounted) setState(() { _stkBusy = false; _stkMsg = null; _error = apiError(e); });
    }
  }

  /// Returns the M-Pesa method string and amounts, accounting for optional cash split.
  ({String method, num cash, num mpesa}) _mpesaSplit() {
    final cash = _mpesaCashNum;
    if (cash > 0 && cash < _total) {
      return (method: 'mpesa_cash', cash: cash, mpesa: _total - cash);
    }
    return (method: 'mpesa', cash: 0, mpesa: _total);
  }

  void _completeNonCash() {
    switch (_nonCash) {
      case PayMethod.credit:
        if (_customer == null) {
          setState(() => _error = 'Select a customer for credit sales');
          return;
        }
        _complete(method: 'credit', amountPaid: 0, change: 0);
      case PayMethod.mpesa:
        final split = _mpesaSplit();
        _complete(
          method: split.method,
          amountPaid: _total,
          change: 0,
          cashAmount: split.cash,
          mpesaAmount: split.mpesa,
          mpesaRef: _refController.text.trim().isEmpty ? null : _refController.text.trim(),
        );
      default:
        break;
    }
  }

  Widget _textField(TextEditingController c, String label, {bool number = false}) => Padding(
    padding: const EdgeInsets.only(bottom: 12),
    child: TextField(
      controller: c,
      keyboardType: number ? const TextInputType.numberWithOptions(decimal: true) : TextInputType.text,
      onChanged: (_) => setState(() => _error = null),
      decoration: InputDecoration(
        labelText: label,
        border: const OutlineInputBorder(),
        isDense: true,
        prefixText: number ? 'KES ' : null,
      ),
    ),
  );

  Widget _phoneField() => Padding(
    padding: const EdgeInsets.only(bottom: 12),
    child: TextField(
      controller: _phone,
      keyboardType: TextInputType.phone,
      onChanged: (_) => setState(() => _error = null),
      decoration: const InputDecoration(
        labelText: 'Customer phone (for STK push)',
        border: OutlineInputBorder(),
        isDense: true,
        prefix: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text('🇰🇪', style: TextStyle(fontSize: 15)),
            SizedBox(width: 4),
            Text('+254', style: TextStyle(fontSize: 14, fontWeight: FontWeight.w500)),
            Icon(Icons.arrow_drop_down, size: 18),
            SizedBox(width: 2),
          ],
        ),
      ),
    ),
  );

  /// Quick add so a new credit customer doesn't need a trip to Manage > Customers.
  Future<void> _addCustomer({String? presetPhone}) async {
    if (!ref.read(isOnlineProvider)) {
      setState(() => _error = 'Adding a customer needs internet. Pick an existing one or reconnect.');
      return;
    }
    final name = TextEditingController();
    final phone = TextEditingController(text: presetPhone ?? _phone.text);
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('New customer'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(
              controller: name,
              autofocus: true,
              textCapitalization: TextCapitalization.words,
              decoration: const InputDecoration(labelText: 'Name', border: OutlineInputBorder(), isDense: true),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: phone,
              keyboardType: TextInputType.phone,
              decoration: const InputDecoration(labelText: 'Phone (optional)', border: OutlineInputBorder(), isDense: true),
            ),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(
            onPressed: () => name.text.trim().isEmpty ? null : Navigator.pop(ctx, true),
            child: const Text('Add'),
          ),
        ],
      ),
    );
    if (ok != true) return;
    try {
      final res = await ref.read(apiClientProvider).dio.post('/customers/', data: {
        'name': name.text.trim(),
        if (phone.text.trim().isNotEmpty) 'phone': phone.text.trim(),
      });
      final d = res.data as Map<String, dynamic>;
      final created = LocalCustomer(
        id: d['id'] as int,
        name: (d['name'] as String?) ?? name.text.trim(),
        phone: d['phone'] as String?,
        email: d['email'] as String?,
        creditBalance: 0,
        totalSpent: 0,
        totalOrders: 0,
        loyaltyPoints: 0,
      );
      final db = ref.read(appDatabaseProvider);
      await db.into(db.localCustomers).insertOnConflictUpdate(created);
      ref.invalidate(cachedCustomersProvider);
      if (mounted) setState(() { _customer = created; _redeemPts = 0; _redeemKes = 0; _error = null; });
    } catch (e) {
      if (mounted) setState(() => _error = apiError(e));
    }
  }

  Widget _customerPicker({required bool optional}) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        _customerSelect(optional: optional),
        Align(
          alignment: Alignment.centerRight,
          child: TextButton.icon(
            onPressed: _addCustomer,
            icon: const Icon(Icons.person_add_alt_1_outlined, size: 18),
            label: const Text('New customer'),
          ),
        ),
      ],
    );
  }

  Widget _customerSelect({required bool optional}) {
    final customers = ref.watch(cachedCustomersProvider);
    return customers.when(
      loading: () => const SizedBox.shrink(),
      error: (_, __) => const SizedBox.shrink(),
      data: (list) => AppSelect<LocalCustomer>(
        label: optional ? 'Customer (optional)' : 'Customer',
        hint: optional ? 'Walk-in' : 'Select customer',
        value: _customer,
        searchable: list.length > 6,
        options: [
          if (optional) const SelectOption('Walk-in', null, leading: Icon(Icons.person_outline)),
          ...list.map((c) => SelectOption(
                c.name,
                c,
                leading: CircleAvatar(
                  radius: 14,
                  child: Text(c.name.isNotEmpty ? c.name[0].toUpperCase() : '?',
                      style: const TextStyle(fontSize: 12)),
                ),
              )),
        ],
        onChanged: (c) => setState(() {
          _customer = c;
          _redeemPts = 0;
          _redeemKes = 0;
          if (c?.phone != null && c!.phone!.isNotEmpty && _phone.text.isEmpty) {
            _phone.text = c.phone!;
          }
        }),
      ),
    );
  }

  Widget _confirmBar({required String label, required VoidCallback? onPressed}) => Material(
    elevation: 8,
    child: SafeArea(
      top: false,
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: SizedBox(
          width: double.infinity,
          child: FilledButton(
            style: FilledButton.styleFrom(padding: const EdgeInsets.symmetric(vertical: 16)),
            onPressed: onPressed,
            child: _saving
                ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
                : Text('$label · ${kes(_total)}'),
          ),
        ),
      ),
    ),
  );

  // ── Submit ────────────────────────────────────────────────────────────────
  Future<void> _complete({
    required String method,
    required num amountPaid,
    required num change,
    num cashAmount = 0,
    num mpesaAmount = 0,
    String? mpesaRef,
  }) async {
    final cart = ref.read(cartProvider);
    if (cart.isEmpty) return;
    // An admin / head manager on "All branches" in a multi-branch shop must say which branch sells.
    final me = ref.read(authControllerProvider).user;
    final branchCount = (ref.read(branchesProvider).valueOrNull ?? const <Branch>[]).where((b) => b.isActive).length;
    if (me != null && seesAllBranches(me.role, me.branchId) && branchCount > 1 && ref.read(activeBranchIdProvider) == null) {
      setState(() => _error = 'Pick the branch you are selling for (top right of the Sell screen), then try again.');
      return;
    }
    setState(() { _saving = true; _error = null; });

    final navigator = Navigator.of(context);
    final cashier = ref.read(authControllerProvider).user?.name ??
        await ref.read(appDatabaseProvider).getMeta('cashier_name');
    final ref_ = mpesaRef ?? (_refController.text.trim().isNotEmpty ? _refController.text.trim() : null);
    final payload = _buildPayload(cart, method, amountPaid, cashAmount, mpesaAmount, mpesaRef: ref_);

    try {
      final db = ref.read(appDatabaseProvider);
      final receiptRef = await db.nextReceiptRef();
      // The goods have already changed hands, so tell the server this is a sale
      // to record (never reject for stock), and when and where it happened.
      payload.addAll({
        'recorded_at_till': true,
        'offline': !ref.read(isOnlineProvider),
        'device_id': await db.deviceId(),
        'receipt_ref': receiptRef,
        'client_created_at': DateTime.now().toUtc().toIso8601String(),
      });

      final controller = ref.read(syncControllerProvider.notifier);
      await controller.enqueueOrder(payload);
      if (ref.read(isOnlineProvider)) controller.syncNow();

      final receipt = _buildReceipt(cart, method, amountPaid, change,
          ref: receiptRef, cashier: cashier);

      ref.read(cartProvider.notifier).clear();
      navigator.pushReplacement(MaterialPageRoute(
        builder: (_) => SuccessScreen(
          method: method,
          change: change,
          total: _total,
          receipt: receipt,
        ),
      ));
    } catch (e) {
      if (mounted) setState(() { _saving = false; _error = apiError(e); });
    }
  }

  Map<String, dynamic> _buildPayload(
      Cart cart, String method, num amountPaid, num cashAmount, num mpesaAmount,
      {String? mpesaRef}) {
    return {
      'items': cart.items
          .map((l) => {
                'product_id': l.product.id,
                'product_name': l.product.name,
                'product_sku': l.product.sku,
                'quantity': qtyForJson(l.qty),
                'unit_price': l.unitPrice,
                if (l.unit != null) ...{
                  'unit_id': l.unit!.id,
                  'unit_name': l.unit!.name,
                  'conversion_factor': l.unit!.factor,
                },
                'discount_amount': cart.lineDiscountWithOffer(l),
              })
          .toList(),
      'discount_amount': cart.cartDiscountAmt + cart.cartOfferAmt + _redeemKes,
      if (_redeemPts > 0) 'loyalty_points_redeemed': _redeemPts,
      'payment_method': method,
      if (this.ref.read(activeBranchIdProvider) != null) 'branch_id': this.ref.read(activeBranchIdProvider),
      'amount_paid': amountPaid,
      if (cashAmount > 0) 'cash_amount': cashAmount,
      if (mpesaAmount > 0) 'mpesa_amount': mpesaAmount,
      if (mpesaRef != null) 'mpesa_ref': mpesaRef,
      if (_customer != null) 'customer_id': _customer!.id,
      if (method == 'credit') 'credit_customer_name': _customer?.name,
      if (method == 'credit') 'credit_customer_phone': _customer?.phone,
    };
  }

  Receipt _buildReceipt(Cart cart, String method, num amountPaid, num change,
      {String? ref, String? cashier}) {
    final s = this.ref.read(printerProvider);
    return Receipt(
      shopName: s.shopName,
      address: s.address,
      phone: s.phone,
      email: s.email,
      kraPin: s.kraPin,
      vatNumber: s.vatNumber,
      footer: s.footer,
      ref: ref,
      cashier: cashier,
      dateTime: DateTime.now(),
      items: cart.items.map((l) => ReceiptLine(l.unit == null ? l.product.name : '${l.product.name} (${l.unit!.name})', l.qty, l.unitPrice, cart.lineNet(l))).toList(),
      subtotal: cart.subtotal,
      discount: cart.cartDiscountAmt + cart.cartOfferAmt + _redeemKes,
      total: _total,
      paymentMethod: method,
      amountPaid: amountPaid,
      change: change,
      customerName: _customer?.name,
    );
  }
}

class _MethodDef {
  final PayMethod method;
  final String label;
  final Widget icon;
  const _MethodDef(this.method, this.label, this.icon);
}

class _Keypad extends StatelessWidget {
  final ValueChanged<String> onKey;
  final VoidCallback onBackspace;
  const _Keypad({required this.onKey, required this.onBackspace});

  @override
  Widget build(BuildContext context) {
    return Container(
      color: const Color(0xFFf2f3f5),
      padding: const EdgeInsets.all(8),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          for (final row in const [['1', '2', '3'], ['4', '5', '6'], ['7', '8', '9'], ['000', '0', '⌫']])
            Row(
              children: [
                for (final k in row)
                  Expanded(
                    child: Padding(
                      padding: const EdgeInsets.all(4),
                      child: Material(
                        color: Colors.white,
                        borderRadius: BorderRadius.circular(8),
                        child: InkWell(
                          borderRadius: BorderRadius.circular(8),
                          onTap: () => k == '⌫' ? onBackspace() : onKey(k),
                          child: Container(
                            height: 52,
                            alignment: Alignment.center,
                            child: k == '⌫'
                                ? const Icon(Icons.backspace_outlined, size: 22)
                                : Text(k, style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w500)),
                          ),
                        ),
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
