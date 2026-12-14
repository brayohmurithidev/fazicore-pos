import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/format.dart';
import '../../core/qty.dart';
import '../../core/theme.dart';
import '../auth/permissions.dart';
import '../promotions/promotion.dart';
import 'cart_controller.dart';
import 'catalog_providers.dart';
import 'sale_unit.dart';
import 'checkout_screen.dart';

Future<void> showCartSheet(BuildContext context) {
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    builder: (_) => const _CartSheet(),
  );
}

/// Asks for a discount %, honouring the owner's permissions: no discounts if switched off, and
/// cashiers need a manager PIN above [kCashierDiscountLimit]%.
Future<void> _applyPercent(
    BuildContext context, WidgetRef ref, String title, num current, void Function(num) apply) async {
  final caps = ref.read(capsProvider);
  if (!caps.canDiscount) {
    ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('You do not have permission to give discounts. Ask a manager.')));
    return;
  }
  final v = await askPercent(context, title, current);
  if (v == null) return;
  final limit = caps.discountLimit;
  if (limit != null && v > limit && v != current) {
    if (!context.mounted) return;
    final ok = await requestManagerApproval(
        context, ref, 'A discount of ${v % 1 == 0 ? v.toInt() : v}% is above the $limit% cashiers can give.');
    if (!ok) return;
  }
  apply(v);
}

/// Prompt for a 0–100 percentage. Returns the value (0 clears), or null if dismissed.
Future<num?> askPercent(BuildContext context, String title, num initial) {
  final ctrl = TextEditingController(text: initial > 0 ? '${initial % 1 == 0 ? initial.toInt() : initial}' : '');
  return showDialog<num>(
    context: context,
    builder: (_) => AlertDialog(
      title: Text(title),
      content: TextField(
        controller: ctrl,
        autofocus: true,
        keyboardType: const TextInputType.numberWithOptions(decimal: true),
        inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[0-9.]'))],
        decoration: const InputDecoration(labelText: 'Percentage', suffixText: '%', border: OutlineInputBorder()),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.pop(context, 0 as num), child: const Text('Clear')),
        FilledButton(
          onPressed: () => Navigator.pop(context, (num.tryParse(ctrl.text.trim()) ?? 0).clamp(0, 100)),
          child: const Text('Apply'),
        ),
      ],
    ),
  );
}

/// Asks for an exact quantity, for products sold by the kilo, litre or metre.
Future<double?> askQuantity(BuildContext context, String title, double initial, String unit) {
  final ctrl = TextEditingController(text: initial > 0 ? fmtQty(initial) : '');
  return showDialog<double>(
    context: context,
    builder: (_) => AlertDialog(
      title: Text(title),
      content: TextField(
        controller: ctrl,
        autofocus: true,
        keyboardType: const TextInputType.numberWithOptions(decimal: true),
        inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[0-9.]'))],
        decoration: InputDecoration(labelText: 'Quantity', suffixText: unit, border: const OutlineInputBorder()),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
        FilledButton(
          onPressed: () => Navigator.pop(context, parseQty(ctrl.text)),
          child: const Text('Set'),
        ),
      ],
    ),
  );
}

class _CartSheet extends ConsumerWidget {
  const _CartSheet();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final cart = ref.watch(cartProvider);
    final notifier = ref.read(cartProvider.notifier);

    if (cart.isEmpty) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (Navigator.of(context).canPop()) Navigator.of(context).pop();
      });
    }

    return SafeArea(
      top: false,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Text('Cart', style: Theme.of(context).textTheme.titleLarge),
                const Spacer(),
                TextButton.icon(
                  icon: const Icon(Icons.delete_outline, size: 18),
                  label: const Text('Clear'),
                  onPressed: () => notifier.clear(),
                ),
              ],
            ),
            const SizedBox(height: 8),
            Flexible(
              child: ListView.separated(
                shrinkWrap: true,
                itemCount: cart.items.length,
                separatorBuilder: (_, __) => const Divider(height: 1),
                itemBuilder: (_, i) => _LineRow(line: cart.items[i], offer: cart.offerFor(cart.items[i]), net: cart.lineNet(cart.items[i])),
              ),
            ),
            const Divider(),
            _summaryRow('Subtotal', kes(cart.subtotal)),
            if (cart.itemDiscountTotal > 0)
              _summaryRow('Item discounts', '−${kes(cart.itemDiscountTotal)}', muted: true),
            if (cart.offersTotal > 0)
              _summaryRow('Offers', '−${kes(cart.offersTotal)}', muted: true),
            if (cart.offers.cart != null)
              _summaryRow(cart.offers.cart!.label, '−${kes(cart.cartOfferAmt)}'),
            // Cart discount row (tappable).
            InkWell(
              onTap: () async {
                await _applyPercent(context, ref, 'Cart discount', cart.cartDiscountPct, notifier.setCartDiscount);
              },
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 6),
                child: Row(
                  children: [
                    Text(cart.cartDiscountPct > 0 ? 'Cart discount (${_pct(cart.cartDiscountPct)}%)' : 'Add cart discount',
                        style: const TextStyle(color: AppColors.brand, fontWeight: FontWeight.w600)),
                    const Spacer(),
                    Text(cart.cartDiscountAmt > 0 ? '−${kes(cart.cartDiscountAmt)}' : '',
                        style: const TextStyle(color: Colors.grey)),
                    const Icon(Icons.chevron_right, size: 18, color: Colors.grey),
                  ],
                ),
              ),
            ),
            const Divider(),
            Row(
              children: [
                const Text('Total', style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold)),
                const Spacer(),
                Text(kes(cart.total), style: const TextStyle(fontSize: 20, fontWeight: FontWeight.bold)),
              ],
            ),
            const SizedBox(height: 12),
            FilledButton.icon(
              style: FilledButton.styleFrom(padding: const EdgeInsets.symmetric(vertical: 14)),
              icon: const Icon(Icons.point_of_sale),
              label: Text('Charge · ${kes(cart.total)}'),
              onPressed: cart.isEmpty
                  ? null
                  : () {
                      Navigator.of(context).pop();
                      Navigator.of(context).push(
                        MaterialPageRoute(builder: (_) => const CheckoutScreen()),
                      );
                    },
            ),
          ],
        ),
      ),
    );
  }

  Widget _summaryRow(String label, String value, {bool muted = false}) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 4),
        child: Row(
          children: [
            Text(label, style: TextStyle(fontSize: 15, color: muted ? Colors.grey : null)),
            const Spacer(),
            Text(value,
                style: TextStyle(
                    fontSize: 15, fontWeight: FontWeight.w600, color: muted ? Colors.grey : null)),
          ],
        ),
      );
}

String _pct(num v) => v % 1 == 0 ? '${v.toInt()}' : '$v';

class _LineRow extends ConsumerWidget {
  final CartLine line;
  final LineOffer? offer;
  final num net;
  const _LineRow({required this.line, this.offer, required this.net});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final notifier = ref.read(cartProvider.notifier);
    final discounted = line.discountPct > 0 || offer != null;
    final cart = ref.watch(cartProvider);
    final atStockLimit = line.product.trackInventory &&
        cart.baseQtyOf(line.product.id) + line.factor > line.product.stockQuantity + 1e-9;
    final rawUnits = ref.watch(unitMetaProvider).valueOrNull?[line.product.id];
    final hint = rawUnits == null ? null : cheaperUnitHint(line, unitsFor(line.product, rawUnits));
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(line.product.name,
                        maxLines: 1, overflow: TextOverflow.ellipsis,
                        style: const TextStyle(fontWeight: FontWeight.w500)),
                    Text(line.unit == null ? '${kes(line.unitPrice)} each' : '${kes(line.unitPrice)} / ${line.unitName}',
                        style: const TextStyle(color: Colors.grey, fontSize: 12)),
                    if (offer != null)
                      Text('${offer!.label} −${kes(offer!.amount)}',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(fontSize: 11, color: Colors.amber.shade800, fontWeight: FontWeight.w600)),
                  ],
                ),
              ),
              _QtyStepper(
                qty: line.qty,
                onDec: () => notifier.setQty(line.key, line.qty - 1),
                onInc: atStockLimit ? null : () => notifier.add(line.product, line.unit),
                onTapQty: line.unit == null && isMeasuredUnit(line.product.unit)
                    ? () async {
                        final v = await askQuantity(context, line.product.name, line.qty, line.product.unit);
                        if (v != null) notifier.setQty(line.key, v);
                      }
                    : null,
              ),
              SizedBox(
                width: 84,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: [
                    Text(kes(net),
                        style: const TextStyle(fontWeight: FontWeight.w600)),
                    if (discounted)
                      Text(kes(line.lineGross),
                          style: const TextStyle(
                              fontSize: 11, color: Colors.grey, decoration: TextDecoration.lineThrough)),
                  ],
                ),
              ),
            ],
          ),
          Align(
            alignment: Alignment.centerLeft,
            child: TextButton.icon(
              style: TextButton.styleFrom(
                padding: const EdgeInsets.symmetric(horizontal: 8),
                minimumSize: Size.zero,
                tapTargetSize: MaterialTapTargetSize.shrinkWrap,
              ),
              icon: Icon(discounted ? Icons.discount : Icons.add, size: 14),
              label: Text(discounted ? 'Item discount: ${_pct(line.discountPct)}% off' : 'Add item discount',
                  style: const TextStyle(fontSize: 12)),
              onPressed: () async {
                await _applyPercent(context, ref, line.product.name, line.discountPct,
                    (v) => notifier.setItemDiscount(line.key, v));
              },
            ),
          ),
          if (hint != null)
            Padding(
              padding: const EdgeInsets.only(left: 8, top: 4),
              child: InkWell(
                borderRadius: BorderRadius.circular(6),
                onTap: () => notifier.switchUnit(line.key, hint.unit, hint.count, hint.remainder),
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                  decoration: BoxDecoration(color: const Color(0xFFEEF2FF), borderRadius: BorderRadius.circular(6)),
                  child: Text(
                    'Switch to ${hint.count} ${hint.unit.name} — save ${kes(hint.saves)}',
                    style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: Color(0xFF4338CA)),
                  ),
                ),
              ),
            ),
          if (atStockLimit)
            const Padding(
              padding: EdgeInsets.only(left: 8, top: 2),
              child: Text('Max stock reached', style: TextStyle(fontSize: 11, color: Colors.red)),
            ),
        ],
      ),
    );
  }
}

class _QtyStepper extends StatelessWidget {
  final double qty;
  final VoidCallback onDec;
  final VoidCallback? onInc; // null when at the stock ceiling
  final VoidCallback? onTapQty; // set for kg/litre products: type an exact quantity
  const _QtyStepper({required this.qty, required this.onDec, required this.onInc, this.onTapQty});

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        IconButton(
          visualDensity: VisualDensity.compact,
          icon: Icon(qty <= 1 ? Icons.delete_outline : Icons.remove_circle_outline),
          onPressed: onDec,
        ),
        InkWell(
          onTap: onTapQty,
          child: SizedBox(
            width: onTapQty != null ? 48 : 24,
            child: Text(fmtQty(qty), textAlign: TextAlign.center,
                style: TextStyle(
                  fontWeight: FontWeight.w600,
                  decoration: onTapQty != null ? TextDecoration.underline : null,
                )),
          ),
        ),
        IconButton(
          visualDensity: VisualDensity.compact,
          icon: const Icon(Icons.add_circle_outline),
          onPressed: onInc,
        ),
      ],
    );
  }
}
