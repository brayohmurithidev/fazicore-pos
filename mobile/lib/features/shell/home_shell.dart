import 'dart:async';

import '../settings/phone_settings.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../auth/app_lock.dart';
import '../branch/active_branch.dart';
import '../push/push.dart';
import '../auth/permissions.dart';
import '../../core/theme.dart';
import '../auth/auth_controller.dart';
import '../dashboard/dashboard_screen.dart';
import '../reports/reports_screen.dart';
import '../sales/sales_screen.dart';
import '../sales/sales_repository.dart';
import '../reports/reports_repository.dart';
import '../sell/sell_screen.dart';
import '../sync/connectivity.dart';
import '../sync/sync_engine.dart';
import '../attendance/attendance_screen.dart';
import 'more_screen.dart';

/// Bottom-nav container for the companion's main tabs.
class HomeShell extends ConsumerStatefulWidget {
  const HomeShell({super.key});

  @override
  ConsumerState<HomeShell> createState() => _HomeShellState();
}

class _HomeShellState extends ConsumerState<HomeShell> with WidgetsBindingObserver {
  int _index = 0;
  Type? _shownTab; // which screen the current tab holds (set in build)
  final _tabShownAt = <Type, DateTime>{};
  final _openedAt = DateTime.now();

  /// Sign out after this long with no touch, so a till left on the counter locks itself.
  static const _idleLimit = Duration(minutes: 10);
  DateTime _lastTouch = DateTime.now();
  Timer? _idleTimer;
  Timer? _syncTimer;

  Future<void> _checkIdle() async {
    if (ref.read(appLockedProvider)) return;
    final last = _lastTouch.isAfter(appUnlockedAt) ? _lastTouch : appUnlockedAt;
    if (DateTime.now().difference(last) < _idleLimit) return;
    final id = ref.read(authControllerProvider).user?.id;
    // Fingerprint unlock turned on: lock the screen and keep the session.
    // Otherwise sign out, which needs the PIN again.
    if (id != null && await AppLock.enabledFor(ref, id)) {
      ref.read(appLockedProvider.notifier).state = true;
      return;
    }
    _idleTimer?.cancel();
    ref.read(authControllerProvider.notifier).logout();
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    // Keep stock fresh while the app stays open (other devices change it too).
    _syncTimer = Timer.periodic(const Duration(minutes: 3), (_) {
      if (ref.read(isOnlineProvider)) ref.read(syncControllerProvider.notifier).syncNow();
    });
    _idleTimer = Timer.periodic(const Duration(seconds: 30), (_) => _checkIdle());
    WidgetsBinding.instance.addPostFrameCallback((_) {
      ref.read(syncControllerProvider.notifier).syncNow();
      startPush(ref);
      promptShiftOnLogin(context, ref,
          isAdmin: ref.read(authControllerProvider).user?.isAdmin ?? false);
    });
  }

  @override
  void dispose() {
    _idleTimer?.cancel();
    _syncTimer?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      _checkIdle();
      if (ref.read(isOnlineProvider)) {
        ref.read(syncControllerProvider.notifier).syncIfStale(const Duration(seconds: 15));
        _refreshTab();
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    ref.listen(connectivityProvider, (prev, next) {
      final wasOffline = prev?.valueOrNull == false;
      final isOnline = next.valueOrNull == true;
      if (wasOffline && isOnline) ref.read(syncControllerProvider.notifier).syncNow();
    });

    ref.watch(phoneSettingsProvider); // load this phone's settings early
    final user = ref.watch(authControllerProvider).user;
    final isCashier = user?.isCashier ?? false;

    // Cashiers only need: Sell (FAB) · Sales · More
    // Everyone else: Sell (FAB) · Dashboard · Sales · Reports · More
    // Stock keeper (as on desktop): no selling, no dashboard. Reports · More.
    final isStock = user?.isStock ?? false;
    final seesReports = ref.watch(capsProvider).canSeeManagerReports;
    final tabs = isStock
        ? const [ReportsScreen(), MoreScreen()]
        : isCashier
            ? const [SellScreen(), SalesScreen(), MoreScreen()]
            : [
                const SellScreen(),
                seesReports ? const DashboardScreen() : const PermissionOff(title: 'Dashboard', message: 'Reports are turned off for your role. Ask the owner.'),
                const SalesScreen(),
                seesReports ? const ReportsScreen() : const PermissionOff(title: 'Reports', message: 'Reports are turned off for your role. Ask the owner.'),
                const MoreScreen(),
              ];

    // Clamp index in case the tab count shrank on role change
    final safeIndex = _index.clamp(0, tabs.length - 1);
    if (safeIndex != _index) WidgetsBinding.instance.addPostFrameCallback((_) => setState(() => _index = safeIndex));

    final onSell = !isStock && safeIndex == 0;
    _shownTab = tabs[safeIndex].runtimeType;

    return Listener(
      behavior: HitTestBehavior.translucent,
      onPointerDown: (_) => _lastTouch = DateTime.now(),
      onPointerMove: (_) => _lastTouch = DateTime.now(),
      child: Stack(children: [
      Scaffold(
      body: KeyedSubtree(
        key: ValueKey('branch-${ref.watch(activeBranchIdProvider)}'),
        child: IndexedStack(index: safeIndex, children: tabs),
      ),
      floatingActionButtonLocation: FloatingActionButtonLocation.centerDocked,
      floatingActionButton: isStock ? null : SizedBox(
        width: 64,
        height: 64,
        child: FloatingActionButton(
          onPressed: () => setState(() => _index = 0),
          backgroundColor: AppColors.brand,
          foregroundColor: Colors.white,
          elevation: onSell ? 6 : 3,
          shape: const CircleBorder(),
          child: const Icon(Icons.point_of_sale, size: 28),
        ),
      ),
      bottomNavigationBar: BottomAppBar(
        height: 64,
        color: Colors.white,
        surfaceTintColor: Colors.transparent,
        shape: const CircularNotchedRectangle(),
        notchMargin: 8,
        padding: EdgeInsets.zero,
        child: Row(
          children: isStock
              ? [
                  _NavItem(icon: Icons.bar_chart_outlined, activeIcon: Icons.bar_chart, label: 'Reports', index: 0, current: safeIndex, onTap: _select),
                  _NavItem(icon: Icons.more_horiz,         activeIcon: Icons.more_horiz, label: 'More',    index: 1, current: safeIndex, onTap: _select),
                ]
              : isCashier
              ? [
                  _NavItem(icon: Icons.receipt_long_outlined, activeIcon: Icons.receipt_long, label: 'Sales',   index: 1, current: safeIndex, onTap: _select),
                  _SellGap(selected: onSell),
                  _NavItem(icon: Icons.more_horiz,            activeIcon: Icons.more_horiz,   label: 'More',    index: 2, current: safeIndex, onTap: _select),
                ]
              : [
                  _NavItem(icon: Icons.dashboard_outlined,    activeIcon: Icons.dashboard,     label: 'Dashboard', index: 1, current: safeIndex, onTap: _select),
                  _NavItem(icon: Icons.receipt_long_outlined, activeIcon: Icons.receipt_long,  label: 'Sales',     index: 2, current: safeIndex, onTap: _select),
                  _SellGap(selected: onSell),
                  _NavItem(icon: Icons.bar_chart_outlined,    activeIcon: Icons.bar_chart,     label: 'Reports',   index: 3, current: safeIndex, onTap: _select),
                  _NavItem(icon: Icons.more_horiz,            activeIcon: Icons.more_horiz,    label: 'More',      index: 4, current: safeIndex, onTap: _select),
                ],
        ),
      ),
      ),
      if (ref.watch(appLockedProvider)) const Positioned.fill(child: LockScreen()),
      ]),
    );
  }

  void _select(int i) {
    setState(() => _index = i);
    // Opening a tab re-reads its data, at most every 30 s per tab.
    WidgetsBinding.instance.addPostFrameCallback((_) => _refreshTab());
  }

  /// Fresh data for the tab on screen. Sell/catalogue: a quick delta sync. Server-backed tabs: re-fetch.
  void _refreshTab() {
    final t = _shownTab;
    if (t == null || !ref.read(isOnlineProvider)) return;
    final last = _tabShownAt[t] ?? _openedAt; // every tab loads once at start
    if (DateTime.now().difference(last) < const Duration(seconds: 30)) return;
    _tabShownAt[t] = DateTime.now();
    if (t == SellScreen) {
      ref.read(syncControllerProvider.notifier).syncIfStale();
    } else if (t == DashboardScreen) {
      refreshDashboardData(ref);
    } else if (t == SalesScreen) {
      ref.invalidate(salesProvider);
    } else if (t == ReportsScreen) {
      ref.invalidate(dailyReportProvider);
      ref.invalidate(salesTrendEndingProvider);
    }
  }
}

/// The gap under the centre Sell button, with its label so the icon is clear.
class _SellGap extends StatelessWidget {
  final bool selected;
  const _SellGap({required this.selected});

  @override
  Widget build(BuildContext context) => SizedBox(
        width: 72,
        child: Align(
          alignment: Alignment.bottomCenter,
          child: Padding(
            padding: const EdgeInsets.only(bottom: 6),
            child: Text('Sell',
                style: TextStyle(
                  fontSize: 11,
                  fontWeight: FontWeight.w700,
                  color: selected ? AppColors.brand : Colors.grey.shade600,
                )),
          ),
        ),
      );
}

class _NavItem extends StatelessWidget {
  final IconData icon;
  final IconData activeIcon;
  final String label;
  final int index;
  final int current;
  final ValueChanged<int> onTap;
  const _NavItem({
    required this.icon,
    required this.activeIcon,
    required this.label,
    required this.index,
    required this.current,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final selected = current == index;
    final color = selected ? AppColors.brand : Colors.grey.shade500;
    return Expanded(
      child: InkWell(
        onTap: () => onTap(index),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Icon(selected ? activeIcon : icon, color: color, size: 22),
            const SizedBox(height: 2),
            Text(label, style: TextStyle(color: color, fontSize: 10, fontWeight: FontWeight.w500)),
          ],
        ),
      ),
    );
  }
}
