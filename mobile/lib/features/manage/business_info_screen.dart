import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api_client.dart';
import '../../core/providers.dart';
import '../auth/auth_controller.dart';
import '../printing/printer_service.dart';

class BusinessInfoScreen extends ConsumerStatefulWidget {
  const BusinessInfoScreen({super.key});

  @override
  ConsumerState<BusinessInfoScreen> createState() => _BusinessInfoScreenState();
}

class _BusinessInfoScreenState extends ConsumerState<BusinessInfoScreen> {
  late final _settings = ref.read(printerProvider);
  late final _kra = TextEditingController(text: _settings.kraPin);
  late final _vat = TextEditingController(text: _settings.vatNumber);
  late final _name = TextEditingController(text: _settings.shopName);
  late final _phone = TextEditingController(text: _settings.phone);
  late final _email = TextEditingController(text: _settings.email);
  bool _savingProfile = false;

  @override
  void dispose() {
    _kra.dispose();
    _vat.dispose();
    _name.dispose();
    _phone.dispose();
    _email.dispose();
    super.dispose();
  }

  void _save() {
    ref.read(printerProvider.notifier).setTaxInfo(
          kraPin: _kra.text.trim(),
          vatNumber: _vat.text.trim(),
        );
    ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Saved')));
  }

  /// Saves to the business profile on the server, so every phone and till prints the same.
  Future<void> _saveProfile() async {
    if (_name.text.trim().isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Enter the business name')));
      return;
    }
    setState(() => _savingProfile = true);
    final msg = ScaffoldMessenger.of(context);
    try {
      await ref.read(apiClientProvider).dio.patch('/org/settings', data: {
        'name': _name.text.trim(),
        'phone': _phone.text.trim(),
        'email': _email.text.trim(),
      });
      final db = ref.read(appDatabaseProvider);
      await db.setMeta('org_name', _name.text.trim());
      await db.setMeta('org_phone', _phone.text.trim());
      await db.setMeta('org_email', _email.text.trim());
      await ref.read(printerProvider.notifier).reload();
      msg.showSnackBar(const SnackBar(content: Text('Business details saved')));
    } catch (e) {
      msg.showSnackBar(SnackBar(content: Text(apiError(e))));
    } finally {
      if (mounted) setState(() => _savingProfile = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final biz = ref.watch(printerProvider);
    final isAdmin = ref.watch(authControllerProvider).user?.isAdmin ?? false;
    return Scaffold(
      appBar: AppBar(title: const Text('Business information')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (isAdmin) ...[
            const Text('Business details (printed on receipts)',
                style: TextStyle(fontWeight: FontWeight.w700, fontSize: 13, color: Colors.grey)),
            const SizedBox(height: 12),
            TextField(
              controller: _name,
              decoration: const InputDecoration(labelText: 'Business name', border: OutlineInputBorder(), isDense: true),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _phone,
              keyboardType: TextInputType.phone,
              decoration: const InputDecoration(labelText: 'Phone', border: OutlineInputBorder(), isDense: true),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _email,
              keyboardType: TextInputType.emailAddress,
              decoration: const InputDecoration(labelText: 'Email', border: OutlineInputBorder(), isDense: true),
            ),
            const SizedBox(height: 8),
            Text('Saved to your business, so every phone and till shows the same.',
                style: TextStyle(color: Colors.grey.shade600, fontSize: 12)),
            const SizedBox(height: 8),
            Align(
              alignment: Alignment.centerRight,
              child: FilledButton(
                onPressed: _savingProfile ? null : _saveProfile,
                child: _savingProfile
                    ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
                    : const Text('Save details'),
              ),
            ),
          ] else
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(biz.shopName, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.bold)),
                  const SizedBox(height: 6),
                  if (biz.phone.isNotEmpty) _line(Icons.phone_outlined, biz.phone),
                  if (biz.email.isNotEmpty) _line(Icons.email_outlined, biz.email),
                  const SizedBox(height: 6),
                  Row(
                    children: [
                      const Icon(Icons.cloud_done_outlined, size: 14, color: Colors.grey),
                      const SizedBox(width: 4),
                      Expanded(
                        child: Text('Synced from your business profile. Edit name/phone on the web admin.',
                            style: TextStyle(color: Colors.grey.shade600, fontSize: 12)),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(biz.shopName, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.bold)),
                  const SizedBox(height: 6),
                  if (biz.phone.isNotEmpty) _line(Icons.phone_outlined, biz.phone),
                  if (biz.email.isNotEmpty) _line(Icons.email_outlined, biz.email),
                  const SizedBox(height: 6),
                  Row(
                    children: [
                      const Icon(Icons.cloud_done_outlined, size: 14, color: Colors.grey),
                      const SizedBox(width: 4),
                      Expanded(
                        child: Text('Synced from your business profile. Edit name/phone on the web admin.',
                            style: TextStyle(color: Colors.grey.shade600, fontSize: 12)),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 20),
          const Text('Tax details (printed on receipts)',
              style: TextStyle(fontWeight: FontWeight.w700, fontSize: 13, color: Colors.grey)),
          const SizedBox(height: 12),
          TextField(
            controller: _kra,
            textCapitalization: TextCapitalization.characters,
            decoration: const InputDecoration(
                labelText: 'KRA PIN', hintText: 'P051234567W', border: OutlineInputBorder(), isDense: true),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _vat,
            decoration: const InputDecoration(
                labelText: 'VAT number', border: OutlineInputBorder(), isDense: true),
          ),
          const SizedBox(height: 16),
          Align(
            alignment: Alignment.centerRight,
            child: FilledButton(onPressed: _save, child: const Text('Save')),
          ),
        ],
      ),
    );
  }

  Widget _line(IconData icon, String text) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 2),
        child: Row(
          children: [
            Icon(icon, size: 16, color: Colors.grey),
            const SizedBox(width: 8),
            Expanded(child: Text(text)),
          ],
        ),
      );
}
