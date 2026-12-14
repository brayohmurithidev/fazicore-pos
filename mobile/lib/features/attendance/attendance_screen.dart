import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';

import '../../core/api_client.dart';
import '../../core/format.dart';
import 'attendance_repository.dart';

class AttendanceScreen extends ConsumerStatefulWidget {
  const AttendanceScreen({super.key});

  @override
  ConsumerState<AttendanceScreen> createState() => _AttendanceScreenState();
}

class _AttendanceScreenState extends ConsumerState<AttendanceScreen> {
  DateTime _date = DateTime.now();

  String get _dateKey => DateFormat('yyyy-MM-dd').format(_date);

  void _prev() => setState(() => _date = _date.subtract(const Duration(days: 1)));
  void _next() {
    final tomorrow = _date.add(const Duration(days: 1));
    if (tomorrow.isAfter(DateTime.now())) return;
    setState(() => _date = tomorrow);
  }

  String _formatDuration(Duration d) {
    final h = d.inHours;
    final m = d.inMinutes.remainder(60);
    if (h == 0) return '${m}m';
    return '${h}h ${m}m';
  }

  @override
  Widget build(BuildContext context) {
    final async = ref.watch(attendanceProvider(_dateKey));

    return Scaffold(
      appBar: AppBar(title: const Text('Attendance')),
      body: RefreshIndicator(
        onRefresh: () async {
          ref.invalidate(myShiftProvider);
          ref.invalidate(attendanceProvider(_dateKey));
          await ref.read(attendanceProvider(_dateKey).future);
        },
        child: Column(
          children: [
            const MyShiftCard(),
            // Date navigator
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 8),
              child: Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  IconButton(
                    onPressed: _prev,
                    icon: const Icon(Icons.chevron_left),
                  ),
                  const SizedBox(width: 8),
                  Text(
                    DateFormat('EEEE, d MMM yyyy').format(_date),
                    style: Theme.of(context)
                        .textTheme
                        .titleMedium
                        ?.copyWith(fontWeight: FontWeight.w600),
                  ),
                  const SizedBox(width: 8),
                  IconButton(
                    onPressed: _date.add(const Duration(days: 1)).isAfter(DateTime.now())
                        ? null
                        : _next,
                    icon: const Icon(Icons.chevron_right),
                  ),
                ],
              ),
            ),
            Expanded(
              child: async.when(
                loading: () => const Center(child: CircularProgressIndicator()),
                error: (e, _) => ListView(
                  children: [
                    const SizedBox(height: 120),
                    Center(child: Text(apiError(e), textAlign: TextAlign.center)),
                    const SizedBox(height: 12),
                    Center(
                      child: FilledButton(
                        onPressed: () => ref.refresh(attendanceProvider(_dateKey)),
                        child: const Text('Retry'),
                      ),
                    ),
                  ],
                ),
                data: (records) {
                  // one card per person, their shifts inside it
                  final byUser = <int, List<AttendanceRecord>>{};
                  for (final r in records) {
                    byUser.putIfAbsent(r.userId, () => []).add(r);
                  }
                  final people = byUser.values.toList()
                    ..sort((x, y) {
                      final ax = x.any((r) => r.isActive) ? 0 : 1;
                      final ay = y.any((r) => r.isActive) ? 0 : 1;
                      if (ax != ay) return ax - ay;
                      return (x.first.userName ?? '').compareTo(y.first.userName ?? '');
                    });
                  final activeCount = people.where((p) => p.any((r) => r.isActive)).length;
                  final totalDuration = records.fold<Duration>(
                    Duration.zero,
                    (sum, r) => sum + (r.duration ?? Duration.zero),
                  );

                  return ListView(
                    padding: const EdgeInsets.all(16),
                    children: [
                      // Summary row
                      Card(
                        child: Padding(
                          padding: const EdgeInsets.all(16),
                          child: Row(
                            children: [
                              _StatCell(
                                label: 'People',
                                value: people.length.toString(),
                              ),
                              _StatCell(
                                label: 'Active now',
                                value: activeCount.toString(),
                                highlight: activeCount > 0,
                              ),
                              _StatCell(
                                label: 'Hours worked',
                                value: totalDuration > Duration.zero
                                    ? _formatDuration(totalDuration)
                                    : '—',
                              ),
                            ],
                          ),
                        ),
                      ),
                      const SizedBox(height: 16),

                      for (final shifts in people) _PersonCard(shifts: shifts),

                      if (records.isEmpty)
                        const Padding(
                          padding: EdgeInsets.only(top: 80),
                          child: Center(
                            child: Column(
                              children: [
                                Icon(Icons.schedule_outlined,
                                    size: 48, color: Colors.grey),
                                SizedBox(height: 8),
                                Text('No shifts recorded',
                                    style: TextStyle(color: Colors.grey)),
                              ],
                            ),
                          ),
                        ),
                    ],
                  );
                },
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _StatCell extends StatelessWidget {
  final String label;
  final String value;
  final bool highlight;
  const _StatCell({required this.label, required this.value, this.highlight = false});

  @override
  Widget build(BuildContext context) {
    return Expanded(
      child: Column(
        children: [
          Text(
            value,
            style: TextStyle(
              fontSize: 22,
              fontWeight: FontWeight.bold,
              color: highlight ? Colors.green : null,
            ),
          ),
          Text(label, style: const TextStyle(fontSize: 12, color: Colors.grey)),
        ],
      ),
    );
  }
}

class _PersonCard extends StatelessWidget {
  final List<AttendanceRecord> shifts;
  const _PersonCard({required this.shifts});

  @override
  Widget build(BuildContext context) {
    final sorted = [...shifts]..sort((a, b) => a.clockIn.compareTo(b.clockIn));
    final name = sorted.first.userName ?? 'User #${sorted.first.userId}';
    final active = sorted.any((r) => r.isActive);
    final total = sorted.fold<Duration>(Duration.zero, (s, r) => s + (r.duration ?? Duration.zero));
    final hrs = total.inHours;
    final mins = total.inMinutes.remainder(60);
    final worked = total == Duration.zero ? (active ? 'Active' : '0m') : (hrs == 0 ? '${mins}m' : '${hrs}h ${mins}m');
    return Card(
      margin: const EdgeInsets.only(bottom: 8),
      clipBehavior: Clip.antiAlias,
      child: ExpansionTile(
        shape: const Border(),
        collapsedShape: const Border(),
        leading: CircleAvatar(
          backgroundColor: active ? Colors.green.withValues(alpha: 0.15) : Colors.grey.withValues(alpha: 0.15),
          child: Text(name.isEmpty ? '?' : name[0].toUpperCase(),
              style: TextStyle(fontWeight: FontWeight.bold, color: active ? Colors.green : Colors.grey.shade700)),
        ),
        title: Row(
          children: [
            Flexible(child: Text(name, style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 15), overflow: TextOverflow.ellipsis)),
            if (active) ...[
              const SizedBox(width: 8),
              const Text('Active', style: TextStyle(color: Colors.green, fontSize: 12, fontWeight: FontWeight.w600)),
            ],
          ],
        ),
        subtitle: Text('${sorted.length} ${sorted.length == 1 ? 'shift' : 'shifts'} · $worked',
            style: const TextStyle(fontSize: 12, color: Colors.grey)),
        childrenPadding: const EdgeInsets.fromLTRB(12, 0, 12, 4),
        children: [
          for (final r in sorted) _ShiftCard(record: r, isActive: r.isActive, showName: false),
        ],
      ),
    );
  }
}

class _ShiftCard extends StatelessWidget {
  final AttendanceRecord record;
  final bool isActive;
  final bool showName;
  const _ShiftCard({required this.record, required this.isActive, this.showName = true});

  String _formatTime(DateTime dt) => DateFormat('h:mm a').format(dt);

  String _formatDur(Duration d) {
    final h = d.inHours;
    final m = d.inMinutes.remainder(60);
    if (h == 0) return '${m}m';
    return '${h}h ${m}m';
  }

  @override
  Widget build(BuildContext context) {
    final duration = record.duration;
    return Card(
      margin: const EdgeInsets.only(bottom: 8),
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                if (isActive)
                  Container(
                    width: 8,
                    height: 8,
                    margin: const EdgeInsets.only(right: 8),
                    decoration: const BoxDecoration(
                      color: Colors.green,
                      shape: BoxShape.circle,
                    ),
                  ),
                if (showName)
                  Expanded(
                    child: Text(
                      record.userName ?? 'User #${record.userId}',
                      style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 15),
                    ),
                  )
                else
                  const Spacer(),
                if (isActive)
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                    decoration: BoxDecoration(
                      color: Colors.green.withValues(alpha: 0.15),
                      borderRadius: BorderRadius.circular(12),
                    ),
                    child: const Text('Active',
                        style: TextStyle(
                            color: Colors.green,
                            fontSize: 12,
                            fontWeight: FontWeight.w600)),
                  ),
              ],
            ),
            const SizedBox(height: 8),
            Row(
              children: [
                const Icon(Icons.login, size: 14, color: Colors.grey),
                const SizedBox(width: 4),
                Text(_formatTime(record.clockIn),
                    style: const TextStyle(fontSize: 13)),
                if (record.clockOut != null) ...[
                  const Text(' → ',
                      style: TextStyle(color: Colors.grey, fontSize: 13)),
                  const Icon(Icons.logout, size: 14, color: Colors.grey),
                  const SizedBox(width: 4),
                  Text(_formatTime(record.clockOut!),
                      style: const TextStyle(fontSize: 13)),
                ],
                if (duration != null) ...[
                  const Spacer(),
                  Text(_formatDur(duration),
                      style: const TextStyle(
                          color: Colors.grey, fontSize: 13)),
                ],
              ],
            ),
            if (record.openingFloat != null || record.closingCash != null) ...[
              const SizedBox(height: 6),
              Row(
                children: [
                  if (record.openingFloat != null)
                    Text('Float: ${kes(record.openingFloat!)}',
                        style: const TextStyle(fontSize: 12, color: Colors.grey)),
                  if (record.openingFloat != null && record.closingCash != null)
                    const Text(' · ',
                        style: TextStyle(fontSize: 12, color: Colors.grey)),
                  if (record.closingCash != null)
                    Text('Close: ${kes(record.closingCash!)}',
                        style: const TextStyle(fontSize: 12, color: Colors.grey)),
                ],
              ),
            ],
            if (record.shiftNotes != null && record.shiftNotes!.isNotEmpty) ...[
              const SizedBox(height: 4),
              Text(record.shiftNotes!,
                  style: const TextStyle(fontSize: 12, color: Colors.grey),
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis),
            ],
          ],
        ),
      ),
    );
  }
}

/// Asks for a cash amount. Returns the amount, null for "skip", or
/// [_cancelled] when the person backs out.
const _cancelled = -1.0;

Future<double?> _askCash(BuildContext context, {required bool opening}) {
  final ctrl = TextEditingController();
  return showDialog<double?>(
    context: context,
    builder: (_) => AlertDialog(
      title: Text(opening ? 'Starting cash' : 'Count the cash drawer'),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            opening
                ? 'How much cash is in the drawer right now? We use this to check your cash at the end of the day.'
                : 'Count the cash in the drawer and enter the total. Your manager will see if it matches the sales.',
            style: const TextStyle(color: Colors.grey),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: ctrl,
            autofocus: true,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[0-9.]'))],
            decoration: const InputDecoration(
                labelText: 'Amount', prefixText: 'KES ', border: OutlineInputBorder()),
          ),
        ],
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context, _cancelled),
          child: const Text('Cancel'),
        ),
        TextButton(
          onPressed: () => Navigator.pop(context, null),
          child: Text(opening ? 'Skip' : 'Clock out without counting'),
        ),
        FilledButton(
          onPressed: () {
            final v = double.tryParse(ctrl.text.trim());
            if (v != null) Navigator.pop(context, v);
          },
          child: Text(opening ? 'Save' : 'Save and clock out'),
        ),
      ],
    ),
  );
}

/// My own shift: clock in with the starting cash, clock out with the cash count.
class MyShiftCard extends ConsumerStatefulWidget {
  const MyShiftCard();

  @override
  ConsumerState<MyShiftCard> createState() => MyShiftCardState();
}

class MyShiftCardState extends ConsumerState<MyShiftCard> {
  bool _busy = false;

  Future<void> _run(Future<void> Function() action) async {
    setState(() => _busy = true);
    try {
      await action();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(apiError(e))));
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _in() async {
    final v = await _askCash(context, opening: true);
    if (v == _cancelled || !mounted) return;
    await _run(() => clockIn(ref, openingFloat: v));
  }

  Future<void> _out(AttendanceRecord r) async {
    final v = await _askCash(context, opening: false);
    if (v == _cancelled || !mounted) return;
    await _run(() => clockOut(ref, r.id, closingCash: v));
  }

  @override
  Widget build(BuildContext context) {
    final async = ref.watch(myShiftProvider);
    final shift = async.valueOrNull;
    if (async.isLoading && shift == null) return const SizedBox(height: 4);
    final on = shift != null;
    return Card(
      margin: const EdgeInsets.fromLTRB(16, 0, 16, 8),
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Row(
          children: [
            Icon(Icons.circle, size: 10, color: on ? Colors.green : Colors.grey),
            const SizedBox(width: 8),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(on ? 'You are clocked in' : 'You are clocked out',
                      style: const TextStyle(fontWeight: FontWeight.w600)),
                  if (on)
                    Text(
                      'Since ${DateFormat('h:mm a').format(shift.clockIn.toLocal())}'
                      '${shift.openingFloat != null ? ' · Float ${kes(shift.openingFloat!)}' : ''}',
                      style: const TextStyle(fontSize: 12, color: Colors.grey),
                    ),
                ],
              ),
            ),
            FilledButton(
              onPressed: _busy ? null : (on ? () => _out(shift) : _in),
              child: Text(on ? 'Clock out' : 'Clock in'),
            ),
          ],
        ),
      ),
    );
  }
}

bool _askedThisSession = false;

/// Shown once after login. No open shift: offer to clock in. Open shift with
/// no starting cash recorded: ask for it. Always skippable.
Future<void> promptShiftOnLogin(BuildContext context, WidgetRef ref, {required bool isAdmin}) async {
  if (_askedThisSession) return;
  _askedThisSession = true;
  try {
    final shift = await ref.read(myShiftProvider.future);
    if (!context.mounted) return;
    if (shift == null) {
      final go = await showDialog<bool>(
        context: context,
        builder: (c) => AlertDialog(
          title: const Text('Start your shift?'),
          content: const Text('Clock in so your sales and cash are tracked for today.'),
          actions: [
            TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('Not now')),
            FilledButton(onPressed: () => Navigator.pop(c, true), child: const Text('Clock in')),
          ],
        ),
      );
      if (go != true || !context.mounted) return;
      final v = isAdmin ? null : await _askCash(context, opening: true);
      if (v == _cancelled) return;
      await clockIn(ref, openingFloat: v);
    } else if (shift.openingFloat == null && !isAdmin) {
      final v = await _askCash(context, opening: true);
      if (v == null || v == _cancelled) return;
      await setOpeningFloat(ref, v);
    }
  } catch (_) {
    // Never block the app on this prompt.
  }
}

/// Call instead of logging out directly. Asks about the open shift first.
Future<void> signOutWithShiftCheck(BuildContext context, WidgetRef ref,
    {required bool isAdmin, required Future<void> Function() logout}) async {
  AttendanceRecord? shift;
  try {
    shift = await ref.read(myShiftProvider.future);
  } catch (_) {}
  if (shift == null || !context.mounted) return logout();
  final choice = await showDialog<String>(
    context: context,
    builder: (c) => AlertDialog(
      title: const Text('Clock out before signing out?'),
      content: const Text(
          'Your shift is still open. Clock out to count the drawer and end your shift, or just sign out and keep it running.'),
      actions: [
        TextButton(onPressed: () => Navigator.pop(c, 'cancel'), child: const Text('Cancel')),
        TextButton(onPressed: () => Navigator.pop(c, 'out'), child: const Text('Sign out only')),
        FilledButton(onPressed: () => Navigator.pop(c, 'both'), child: const Text('Clock out')),
      ],
    ),
  );
  if (choice == null || choice == 'cancel') return;
  if (choice == 'both') {
    double? v;
    if (!isAdmin && context.mounted) {
      v = await _askCash(context, opening: false);
      if (v == _cancelled) return;
    }
    try {
      await clockOut(ref, shift.id, closingCash: v);
    } catch (e) {
      if (context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(apiError(e))));
      }
      return;
    }
  }
  await logout();
}
