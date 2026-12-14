import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/text.dart';
import '../sync/outbox.dart';
import 'expenses_repository.dart';

class ExpensesScreen extends ConsumerWidget {
  const ExpensesScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final async = ref.watch(expensesProvider);
    final period = ref.watch(expensePeriodProvider);
    final pending = ref.watch(pendingExpensesProvider).valueOrNull ?? const [];
    return Scaffold(
      appBar: AppBar(title: const Text('Expenses')),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () async {
          final saved = await Navigator.of(context)
              .push<bool>(MaterialPageRoute(builder: (_) => const _ExpenseForm()));
          if (saved == true) {
            ref.invalidate(expensesProvider);
            ref.invalidate(pendingExpensesProvider);
          }
        },
        icon: const Icon(Icons.add),
        label: const Text('Add expense'),
      ),
      body: Column(
        children: [
          SizedBox(
            height: 52,
            child: ListView(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 4),
              children: [
                for (final p in const [('today', 'Today'), ('month', 'This month'), ('all', 'All time')])
                  Padding(
                    padding: const EdgeInsets.only(right: 8),
                    child: ChoiceChip(
                      label: Text(p.$2),
                      selected: period == p.$1,
                      onSelected: (_) => ref.read(expensePeriodProvider.notifier).state = p.$1,
                    ),
                  ),
              ],
            ),
          ),
          Expanded(
            child: RefreshIndicator(
              onRefresh: () async {
                ref.invalidate(pendingExpensesProvider);
                ref.invalidate(expensesProvider);
                await ref.read(expensesProvider.future);
              },
              child: async.when(
                loading: () => const Center(child: CircularProgressIndicator()),
                error: (e, _) => ListView(children: [
                  for (final p in pending) _pendingTile(p),
                  const SizedBox(height: 100),
                  Center(
                    child: Text(
                      isNoConnection(e) ? 'No internet. Saved expenses show once you are back online.' : apiError(e),
                      textAlign: TextAlign.center,
                      style: const TextStyle(color: Colors.grey),
                    ),
                  ),
                ]),
                data: (items) {
                  final total = items.fold<double>(0, (a, e) => a + e.amount);
                  if (items.isEmpty && pending.isEmpty) {
                    return ListView(children: const [
                      SizedBox(height: 120),
                      Center(child: Text('No expenses in this period', style: TextStyle(color: Colors.grey))),
                    ]);
                  }
                  return ListView(
                    padding: const EdgeInsets.only(bottom: 88),
                    children: [
                      Padding(
                        padding: const EdgeInsets.fromLTRB(16, 4, 16, 8),
                        child: Card(
                          child: ListTile(
                            title: const Text('Total spent'),
                            trailing: Text(kes(total),
                                style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 18)),
                          ),
                        ),
                      ),
                      for (final p in pending) _pendingTile(p),
                      for (final e in items)
                        ListTile(
                          title: Text(capFirst(e.category)),
                          subtitle: Text([
                            dateTimeShort(e.date).split(',').first,
                            if (e.description != null && e.description!.isNotEmpty) e.description!,
                            if (e.fromTill) 'paid from till',
                          ].join(' · ')),
                          trailing: Text(kes(e.amount), style: const TextStyle(fontWeight: FontWeight.w600)),
                        ),
                    ],
                  );
                },
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _pendingTile(Map<String, dynamic> p) => ListTile(
        leading: const Icon(Icons.schedule, color: Colors.orange),
        title: Text(capFirst((p['category'] ?? 'other').toString())),
        subtitle: const Text('Not sent yet. It will go when you are online.'),
        trailing: Text(kes((p['amount'] as num)), style: const TextStyle(fontWeight: FontWeight.w600)),
      );
}

class _ExpenseForm extends ConsumerStatefulWidget {
  const _ExpenseForm();

  @override
  ConsumerState<_ExpenseForm> createState() => _ExpenseFormState();
}

class _ExpenseFormState extends ConsumerState<_ExpenseForm> {
  String _category = 'supplies';
  final _amount = TextEditingController();
  final _desc = TextEditingController();
  DateTime _date = DateTime.now();
  bool _fromTill = false;
  bool _saving = false;
  String? _error;

  @override
  void dispose() {
    _amount.dispose();
    _desc.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    final amount = double.tryParse(_amount.text.trim());
    if (amount == null || amount <= 0) {
      setState(() => _error = 'Enter the amount spent');
      return;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    final nav = Navigator.of(context);
    final msg = ScaffoldMessenger.of(context);
    try {
      final sent = await addExpense(ref,
          category: _category,
          amount: amount,
          description: _desc.text.trim(),
          date: _date,
          fromTill: _fromTill);
      nav.pop(true);
      msg.showSnackBar(SnackBar(
          content: Text(sent ? 'Expense saved' : 'Saved on this phone. It will be sent when you are back online.')));
    } catch (e) {
      if (mounted) setState(() {
        _saving = false;
        _error = apiError(e);
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Add expense')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Wrap(
            spacing: 8,
            runSpacing: 4,
            children: [
              for (final c in expenseCategories)
                ChoiceChip(
                  label: Text(capFirst(c)),
                  selected: _category == c,
                  onSelected: (_) => setState(() => _category = c),
                ),
            ],
          ),
          const SizedBox(height: 16),
          TextField(
            controller: _amount,
            autofocus: true,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            decoration: const InputDecoration(labelText: 'Amount (KES)', border: OutlineInputBorder()),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _desc,
            decoration: const InputDecoration(labelText: 'Note (optional)', border: OutlineInputBorder()),
          ),
          const SizedBox(height: 12),
          ListTile(
            contentPadding: EdgeInsets.zero,
            leading: const Icon(Icons.event),
            title: Text('Date: ${_date.day}/${_date.month}/${_date.year}'),
            trailing: const Icon(Icons.edit_calendar_outlined),
            onTap: () async {
              final d = await showDatePicker(
                  context: context,
                  initialDate: _date,
                  firstDate: DateTime(2020),
                  lastDate: DateTime.now());
              if (d != null) setState(() => _date = d);
            },
          ),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('Paid from the till'),
            subtitle: const Text('Counts against the cash you expect at cash-up.'),
            value: _fromTill,
            onChanged: (v) => setState(() => _fromTill = v),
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
                : const Text('Save expense'),
          ),
        ],
      ),
    );
  }
}
