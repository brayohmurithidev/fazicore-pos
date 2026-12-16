import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api_client.dart';
import '../../core/providers.dart';
import '../../core/theme.dart';

const _kPhoneLocal = 'phone_settings_v1'; // this phone only: auto-print
const _kBusiness = 'business_settings_v1'; // shared with desktop through the server

/// Selling and alert choices. The business-wide ones (payment methods, alerts) are saved on the
/// server so phone and desktop agree; auto-print belongs to this phone and its printer.
/// Defaults match how the app behaved before these switches existed.
class PhoneSettings {
  final bool cash, mpesa, credit, lowStockAlerts, expiryAlerts, autoPrint;
  const PhoneSettings({
    this.cash = true,
    this.mpesa = true,
    this.credit = true,
    this.lowStockAlerts = true,
    this.expiryAlerts = true,
    this.autoPrint = false,
  });

  /// Part cash, part M-Pesa: on whenever both are (same rule as desktop).
  bool get split => cash && mpesa;

  /// From the server's business_settings. M-Pesa counts as on when manual or STK is on.
  factory PhoneSettings.fromBusiness(Map<String, dynamic>? j, {bool autoPrint = false}) {
    bool b(String k, bool d) => (j?[k] as bool?) ?? d;
    return PhoneSettings(
      cash: b('cash', true),
      mpesa: b('mpesa_manual', true) || b('mpesa_stk', false),
      credit: b('credit', true),
      lowStockAlerts: b('low_stock_alerts', true),
      expiryAlerts: b('expiry_tracking', true),
      autoPrint: autoPrint,
    );
  }

  /// At least one way to be paid must stay on.
  bool get hasPayMethod => cash || mpesa || credit;
}

class PhoneSettingsController extends StateNotifier<PhoneSettings> {
  final Ref ref;
  Map<String, dynamic>? _business;
  bool _autoPrint = false;
  PhoneSettingsController(this.ref) : super(const PhoneSettings()) {
    reload();
  }

  Future<void> reload() async {
    final db = ref.read(appDatabaseProvider);
    try {
      final rawB = await db.getMeta(_kBusiness);
      _business = (rawB == null || rawB.isEmpty) ? null : jsonDecode(rawB) as Map<String, dynamic>;
      final rawL = await db.getMeta(_kPhoneLocal);
      _autoPrint = rawL != null && rawL.isNotEmpty && ((jsonDecode(rawL) as Map)['auto_print'] as bool? ?? false);
    } catch (_) {}
    if (mounted) state = PhoneSettings.fromBusiness(_business, autoPrint: _autoPrint);
  }

  Future<void> setAutoPrint(bool v) async {
    _autoPrint = v;
    state = PhoneSettings.fromBusiness(_business, autoPrint: v);
    await ref.read(appDatabaseProvider).setMeta(_kPhoneLocal, jsonEncode({'auto_print': v}));
  }

  /// Saves business-wide switches on the server. Returns an error message, or null when saved.
  Future<String?> setBusiness(Map<String, bool> patch) async {
    try {
      final res = await ref.read(apiClientProvider).dio.patch('/org/settings', data: {'business_settings': patch});
      final bs = (res.data as Map)['business_settings'];
      _business = bs == null ? null : Map<String, dynamic>.from(bs as Map);
      await ref.read(appDatabaseProvider).setMeta(_kBusiness, _business == null ? '' : jsonEncode(_business));
      if (mounted) state = PhoneSettings.fromBusiness(_business, autoPrint: _autoPrint);
      return null;
    } catch (e) {
      return apiError(e);
    }
  }
}

final phoneSettingsProvider =
    StateNotifierProvider<PhoneSettingsController, PhoneSettings>((ref) => PhoneSettingsController(ref));

/// Manage store > Selling & alerts. Admin only, like desktop.
class SellingSettingsScreen extends ConsumerWidget {
  const SellingSettingsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = ref.watch(phoneSettingsProvider);
    final ctl = ref.read(phoneSettingsProvider.notifier);

    Future<void> save(Map<String, bool> patch, PhoneSettings after) async {
      if (!after.hasPayMethod) {
        ScaffoldMessenger.of(context)
            .showSnackBar(const SnackBar(content: Text('Keep at least one way to be paid turned on.')));
        return;
      }
      final err = await ctl.setBusiness(patch);
      if (err != null && context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('Not saved: $err')));
      }
    }

    Widget head(String t, [String? sub]) => Padding(
          padding: const EdgeInsets.fromLTRB(20, 20, 20, 6),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(t.toUpperCase(),
                style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: Colors.grey, letterSpacing: .6)),
            if (sub != null) Text(sub, style: const TextStyle(fontSize: 12, color: Colors.grey)),
          ]),
        );

    Widget card(List<Widget> kids) => Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16),
          child: Card(margin: EdgeInsets.zero, child: Column(children: kids)),
        );

    Widget sw(String title, String sub, bool v, ValueChanged<bool> on) => SwitchListTile(
          title: Text(title),
          subtitle: Text(sub, style: const TextStyle(fontSize: 12)),
          value: v,
          activeThumbColor: AppColors.brand,
          onChanged: on,
        );

    return Scaffold(
      appBar: AppBar(title: const Text('Selling & alerts')),
      body: ListView(
        padding: const EdgeInsets.only(bottom: 24),
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 12, 20, 0),
            child: Text('Payment methods and alerts are the business\'s, so they match desktop. Auto-print is for this phone.',
                style: TextStyle(fontSize: 12, color: Colors.grey.shade600)),
          ),
          head('Payment methods', 'What shows at checkout. Shared with desktop.'),
          card([
            sw('Cash', 'Accept cash payments', s.cash,
                (v) => save({'cash': v}, PhoneSettings(cash: v, mpesa: s.mpesa, credit: s.credit))),
            sw('M-Pesa', 'Customer pays by M-Pesa', s.mpesa,
                (v) => save(v ? {'mpesa_manual': true} : {'mpesa_manual': false, 'mpesa_stk': false},
                    PhoneSettings(cash: s.cash, mpesa: v, credit: s.credit))),
            sw('Credit sales', 'Allow sales on credit with debt tracking', s.credit,
                (v) => save({'credit': v}, PhoneSettings(cash: s.cash, mpesa: s.mpesa, credit: v))),
            ListTile(
              dense: true,
              title: const Text('Part cash, part M-Pesa'),
              subtitle: Text(s.split ? 'On, because cash and M-Pesa are both on' : 'Off until cash and M-Pesa are both on',
                  style: const TextStyle(fontSize: 12)),
            ),
          ]),
          head('Receipts', 'This phone only'),
          card([
            sw('Auto-print after a sale', 'Prints as soon as a sale is paid, when a printer is set up', s.autoPrint,
                (v) => ctl.setAutoPrint(v)),
          ]),
          head('Alerts', 'What the bell tells you about. Shared with desktop.'),
          card([
            sw('Low stock alerts', 'Warn when stock is below the minimum', s.lowStockAlerts,
                (v) => save({'low_stock_alerts': v}, s)),
            sw('Expiry alerts', 'Warn when products are expired or close to it', s.expiryAlerts,
                (v) => save({'expiry_tracking': v}, s)),
          ]),
        ],
      ),
    );
  }
}
