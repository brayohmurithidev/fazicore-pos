import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'core/theme.dart';
import 'features/auth/auth_controller.dart';
import 'features/push/push.dart';
import 'router.dart';

class FaziPosApp extends ConsumerWidget {
  const FaziPosApp({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final auth = ref.watch(authControllerProvider);

    // While we read the stored token, show a splash so the router doesn't flicker.
    // The two roots cross-fade instead of cutting, so there is no flash.
    final Widget root;
    if (auth.status == AuthStatus.unknown) {
      root = const MaterialApp(
        key: ValueKey('splash'),
        debugShowCheckedModeBanner: false,
        home: _SplashScreen(),
      );
    } else {
      root = _routerApp(ref);
    }
    return Directionality(
      textDirection: TextDirection.ltr,
      child: ColoredBox(
        color: const Color(0xFF12151C),
        child: AnimatedSwitcher(
          duration: const Duration(milliseconds: 450),
          switchInCurve: Curves.easeOut,
          switchOutCurve: Curves.easeIn,
          child: root,
        ),
      ),
    );
  }

  Widget _routerApp(WidgetRef ref) {
    final router = ref.watch(routerProvider);
    return MaterialApp.router(
      key: const ValueKey('app'),
      title: 'Fazistore POS',
      debugShowCheckedModeBanner: false,
      theme: appTheme,
      routerConfig: router,
      scaffoldMessengerKey: rootMessengerKey,
      // Bump everything up a notch for readability, on top of the user's system
      // text-size preference (clamped so layouts don't break).
      builder: (context, child) {
        final sys = MediaQuery.textScalerOf(context).scale(1.0);
        final scale = (sys * 1.12).clamp(1.0, 1.4);
        return MediaQuery(
          data: MediaQuery.of(context).copyWith(textScaler: TextScaler.linear(scale)),
          // On a tablet, screens stay a readable width in the middle instead of stretching edge to edge.
          child: ColoredBox(
            color: appTheme.scaffoldBackgroundColor,
            child: Align(
              alignment: Alignment.topCenter,
              child: ConstrainedBox(constraints: const BoxConstraints(maxWidth: 900), child: child!),
            ),
          ),
        );
      },
    );
  }
}

class _SplashScreen extends StatelessWidget {
  const _SplashScreen();

  @override
  Widget build(BuildContext context) {
    // Same background and icon position as the Android system splash, so the
    // hand-over is seamless; the brand name fades in below the icon.
    return Scaffold(
      backgroundColor: const Color(0xFF12151C),
      body: Stack(
        children: [
          Center(
            child: Image.asset('assets/icon/app_icon.png', width: 144, height: 144),
          ),
          Align(
            alignment: const Alignment(0, 0.38),
            child: TweenAnimationBuilder<double>(
              tween: Tween(begin: 0, end: 1),
              duration: const Duration(milliseconds: 500),
              builder: (_, v, child) => Opacity(opacity: v, child: child),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: const [
                  Text.rich(
                    TextSpan(children: [
                      TextSpan(text: 'FAZI', style: TextStyle(color: Colors.white, fontSize: 28, fontWeight: FontWeight.w900, letterSpacing: 1)),
                      TextSpan(text: 'STORE', style: TextStyle(color: AppColors.brand, fontSize: 28, fontWeight: FontWeight.w900, letterSpacing: 1)),
                    ]),
                  ),
                  SizedBox(height: 4),
                  Text('POS', style: TextStyle(color: Color(0xFF94a3b8), fontSize: 12, letterSpacing: 6)),
                  SizedBox(height: 6),
                  Text('by Fazilabs Technologies', style: TextStyle(color: Color(0xFF64748b), fontSize: 11)),
                  SizedBox(height: 28),
                  SizedBox(
                    width: 22, height: 22,
                    child: CircularProgressIndicator(strokeWidth: 2.5, color: AppColors.brand),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}
