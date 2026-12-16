import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/providers.dart';
import '../../core/theme.dart';

const _kPhoneSettings = 'phone_settings_v1';

/// Selling and alert choices for THIS phone (desktop keeps its own per computer).
/// Defaults match how the app behaved before these switches existed.
class PhoneSettings {
  final bool cash, mpesa, credit, split, autoPrint, lowStockAlerts, expiryAlerts;
  const PhoneSettings({
    this.cash = true,
    this.mpesa = true,
    this.credit = true,
    this.split = true,
    this.autoPrint = false,
    this.lowStockAlerts = true,
    this.expiryAlerts = true,
  });

  PhoneSettings copyWith({bool? cash, bool? mpesa, bool? credit, bool? split, bool? autoPrint, bool? lowStockAlerts, bool? expiryAlerts}) =>
      PhoneSettings(
        cash: cash ?? this.cash,
        mpesa: mpesa ?? this.mpesa,
        credit: credit ?? this.credit,
        split: split ?? this.split,
        autoPrint: autoPrint ?? this.autoPrint,
        lowStockAlerts: lowStockAlerts ?? this.lowStockAlerts,
        expiryAlerts: expiryAlerts ?? this.expiryAlerts,
      );

  Map<String, dynamic> toJson() => {
        'cash': cash, 'mpesa': mpesa, 'credit': credit, 'split': split,
        'auto_print': autoPrint, 'low_stock': lowStockAlerts, 'expiry': expiryAlerts,
      };

  factory PhoneSettings.fromJson(Map<String, dynamic> j) => PhoneSettings(
        cash: j['cash'] as bool? ?? true,
        mpesa: j['mpesa'] as bool? ?? true,
        credit: j['credit'] as bool? ?? true,
        split: j['split'] as bool? ?? true,
        autoPrint: j['auto_print'] as bool? ?? false,
        lowStockAlerts: j['low_stock'] as bool? ?? true,
        expiryAlerts: j['expiry'] as bool? ?? true,
      );

  /// At least one way to be paid must stay on.
  bool get hasPayMethod => cash || mpesa || credit;
}

class PhoneSettingsController extends StateNotifier<PhoneSettings> {
  final Ref ref;
  PhoneSettingsController(this.ref) : super(const PhoneSettings()) {
    _load();
  }

  Future<void> _load() async {
    final raw = await ref.read(appDatabaseProvider).getMeta(_kPhoneSettings);
    if (raw == null || !mounted) return;
    try {
      state = PhoneSettings.fromJson(jsonDecode(raw) as Map<String, dynamic>);
    } catch (_) {}
  }

  /// Returns false (and changes nothing) if it would leave no way to take payment.
  Future<bool> update(PhoneSettings next) async {
    if (!next.hasPayMethod) return false;
    state = next;
    await ref.read(appDatabaseProvider).setMeta(_kPhoneSettings, jsonEncode(next.toJson()));
    return true;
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

    Future<void> set(PhoneSettings next) async {
      final ok = await ctl.update(next);
      if (!ok && context.mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(const SnackBar(content: Text('Keep at least one way to be paid turned on.')));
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
            child: Text('These apply to this phone only. Desktop keeps its own settings.',
                style: TextStyle(fontSize: 12, color: Colors.grey.shade600)),
          ),
          head('Payment methods', 'What shows at checkout'),
          card([
            sw('Cash', 'Accept cash payments', s.cash, (v) => set(s.copyWith(cash: v))),
            sw('M-Pesa', 'Customer pays by M-Pesa', s.mpesa, (v) => set(s.copyWith(mpesa: v))),
            sw('Credit sales', 'Allow sales on credit with debt tracking', s.credit, (v) => set(s.copyWith(credit: v))),
            sw('Split payment', 'Allow part cash, part M-Pesa', s.split, (v) => set(s.copyWith(split: v))),
          ]),
          head('Receipts'),
          card([
            sw('Auto-print after a sale', 'Prints as soon as a sale is paid, when a printer is set up', s.autoPrint,
                (v) => set(s.copyWith(autoPrint: v))),
          ]),
          head('Alerts', 'What the bell tells you about'),
          card([
            sw('Low stock alerts', 'Warn when stock is below the minimum', s.lowStockAlerts,
                (v) => set(s.copyWith(lowStockAlerts: v))),
            sw('Expiry alerts', 'Warn when products are expired or close to it', s.expiryAlerts,
                (v) => set(s.copyWith(expiryAlerts: v))),
          ]),
        ],
      ),
    );
  }
}
