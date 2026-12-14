import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/env.dart';
import '../../core/theme.dart';

class HelpScreen extends StatelessWidget {
  const HelpScreen({super.key});

  static const _supportEmail = 'support@fazilabs.com';
  static const _supportPhone = '+254 786 839 604';

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Help & support')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Card(
            child: Column(
              children: [
                ListTile(
                  leading: const Icon(Icons.email_outlined),
                  title: const Text('Email support'),
                  subtitle: const Text(_supportEmail),
                  trailing: const Icon(Icons.copy, size: 18),
                  onTap: () => _copy(context, _supportEmail),
                ),
                const Divider(height: 1, indent: 56),
                ListTile(
                  leading: const Icon(Icons.phone_outlined),
                  title: const Text('Call support'),
                  subtitle: const Text(_supportPhone),
                  trailing: const Icon(Icons.copy, size: 18),
                  onTap: () => _copy(context, _supportPhone),
                ),
              ],
            ),
          ),
          const SizedBox(height: 12),
          Card(
            child: Column(
              children: [
                ListTile(
                  leading: const Icon(Icons.storefront_outlined),
                  title: const Text('Fazistore web platform'),
                  subtitle: const Text('fazistore.fazilabs.com'),
                  trailing: const Icon(Icons.open_in_new, size: 18),
                  onTap: () => _open(context, 'https://fazistore.fazilabs.com'),
                ),
                const Divider(height: 1, indent: 56),
                ListTile(
                  leading: const Icon(Icons.public),
                  title: const Text('Fazilabs'),
                  subtitle: const Text('fazilabs.com'),
                  trailing: const Icon(Icons.open_in_new, size: 18),
                  onTap: () => _open(context, 'https://fazilabs.com'),
                ),
              ],
            ),
          ),
          const SizedBox(height: 20),
          const Text('Tips', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 13, color: Colors.grey)),
          const SizedBox(height: 8),
          const Card(
            child: Padding(
              padding: EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  _Tip('Sales made offline are queued and pushed automatically once you reconnect — check "Pending sales" in the More tab.'),
                  SizedBox(height: 12),
                  _Tip('Sync from the More tab to pull the latest products, customers and business details onto this device.'),
                  SizedBox(height: 12),
                  _Tip('Pair your thermal printer in the phone\'s Bluetooth settings first, then select it under Manage store → Receipt printer.'),
                ],
              ),
            ),
          ),
          const SizedBox(height: 24),
          const Center(
            child: Text('Fazistore POS  v${Env.appVersion}',
                style: TextStyle(color: Colors.grey, fontSize: 12)),
          ),
          const SizedBox(height: 4),
          const Center(
            child: Text('Powered by Fazilabs Technologies',
                style: TextStyle(color: Colors.grey, fontSize: 12)),
          ),
        ],
      ),
    );
  }

  Future<void> _open(BuildContext context, String url) async {
    final ok = await launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication);
    if (!ok && context.mounted) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Could not open the link')));
    }
  }

  void _copy(BuildContext context, String text) {
    Clipboard.setData(ClipboardData(text: text));
    ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Copied')));
  }
}

class _Tip extends StatelessWidget {
  final String text;
  const _Tip(this.text);
  @override
  Widget build(BuildContext context) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Icon(Icons.lightbulb_outline, size: 18, color: AppColors.brand),
        const SizedBox(width: 10),
        Expanded(child: Text(text, style: const TextStyle(fontSize: 13))),
      ],
    );
  }
}
