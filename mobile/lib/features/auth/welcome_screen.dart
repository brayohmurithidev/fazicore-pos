import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/providers.dart';

const _bg = Color(0xFF11141C);
const _orange = Color(0xFFF5A020);

const _slides = [
  (
    image: 'assets/welcome/slide1.webp',
    title: 'Sell in seconds',
    body: 'Tap products, take cash or M-Pesa and print a receipt. It keeps working when the internet goes down.',
  ),
  (
    image: 'assets/welcome/slide2.webp',
    title: 'Know your stock',
    body: 'See what you have, what is running low and what is on its way, before a shelf goes empty.',
  ),
  (
    image: 'assets/welcome/slide3.webp',
    title: 'Run every branch',
    body: 'One place for all your shops, your team and your daily sales, from your phone.',
  ),
];

/// First screen on a phone that has never been used: a short tour, then sign in or create an account.
/// A phone that already knows its business skips straight to sign-in.
class WelcomeScreen extends ConsumerStatefulWidget {
  const WelcomeScreen({super.key});

  @override
  ConsumerState<WelcomeScreen> createState() => _WelcomeScreenState();
}

class _WelcomeScreenState extends ConsumerState<WelcomeScreen> {
  final _pages = PageController();
  int _page = 0;
  bool _checked = false;

  @override
  void initState() {
    super.initState();
    ref.read(secureStoreProvider).orgSlug.then((slug) {
      if (!mounted) return;
      if (slug != null && slug.isNotEmpty) {
        context.go('/login');
      } else {
        setState(() => _checked = true);
      }
    });
  }

  @override
  void dispose() {
    _pages.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (!_checked) return const Scaffold(backgroundColor: _bg);
    return Scaffold(
      backgroundColor: _bg,
      body: SafeArea(
        child: Column(
          children: [
            const SizedBox(height: 16),
            const Text.rich(
              TextSpan(children: [
                TextSpan(text: 'FAZI', style: TextStyle(color: Colors.white)),
                TextSpan(text: 'STORE', style: TextStyle(color: _orange)),
              ]),
              style: TextStyle(fontSize: 22, fontWeight: FontWeight.w800, letterSpacing: 1),
            ),
            Expanded(
              child: PageView.builder(
                controller: _pages,
                itemCount: _slides.length,
                onPageChanged: (i) => setState(() => _page = i),
                itemBuilder: (_, i) {
                  final s = _slides[i];
                  return Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 28),
                    child: Column(
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        Flexible(child: Image.asset(s.image, fit: BoxFit.contain)),
                        const SizedBox(height: 12),
                        Text(s.title,
                            textAlign: TextAlign.center,
                            style: const TextStyle(color: Colors.white, fontSize: 26, fontWeight: FontWeight.w800)),
                        const SizedBox(height: 8),
                        Text(s.body,
                            textAlign: TextAlign.center,
                            style: const TextStyle(color: Color(0xFF9AA2B8), fontSize: 15, height: 1.4)),
                      ],
                    ),
                  );
                },
              ),
            ),
            Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                for (var i = 0; i < _slides.length; i++)
                  AnimatedContainer(
                    duration: const Duration(milliseconds: 200),
                    margin: const EdgeInsets.symmetric(horizontal: 4),
                    height: 8,
                    width: i == _page ? 26 : 8,
                    decoration: BoxDecoration(
                      color: i == _page ? _orange : const Color(0xFF3A4260),
                      borderRadius: BorderRadius.circular(4),
                    ),
                  ),
              ],
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(28, 24, 28, 24),
              child: Column(
                children: [
                  SizedBox(
                    width: double.infinity,
                    child: FilledButton(
                      style: FilledButton.styleFrom(
                        backgroundColor: _orange,
                        padding: const EdgeInsets.symmetric(vertical: 16),
                      ),
                      onPressed: () => context.push('/signup'),
                      child: const Text('Create new account',
                          style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700, color: Colors.white)),
                    ),
                  ),
                  const SizedBox(height: 12),
                  SizedBox(
                    width: double.infinity,
                    child: OutlinedButton(
                      style: OutlinedButton.styleFrom(
                        side: const BorderSide(color: Color(0xFF3A4260)),
                        padding: const EdgeInsets.symmetric(vertical: 16),
                      ),
                      onPressed: () => context.push('/login'),
                      child: const Text('I already have an account',
                          style: TextStyle(fontSize: 16, fontWeight: FontWeight.w600, color: Colors.white)),
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
