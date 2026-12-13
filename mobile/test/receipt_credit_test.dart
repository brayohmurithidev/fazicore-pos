import 'package:flutter_test/flutter_test.dart';
import 'package:fazipos_mobile/features/printing/receipt.dart';

Receipt _r(String method, num paid) => Receipt(
      shopName: 'Shop',
      dateTime: DateTime(2026, 12, 13, 9),
      items: const [ReceiptLine('Soda', 2, 50, 100)],
      subtotal: 100,
      total: 100,
      paymentMethod: method,
      amountPaid: paid,
      customerName: 'Amina',
    );

void main() {
  test('credit sale says what is owed', () {
    final t = receiptToText(_r('credit', 0));
    expect(t, contains('SOLD ON CREDIT'));
    expect(t, contains('AMOUNT DUE: KES 100'));
    expect(t, contains('Customer: Amina'));
    expect(t, isNot(contains('Paid: Credit')));
  });

  test('part paid sale shows what was paid and what is left', () {
    final t = receiptToText(_r('cash', 40));
    expect(t, contains('Paid now: KES 40'));
    expect(t, contains('AMOUNT DUE: KES 60'));
  });

  test('fully paid sale is unchanged', () {
    final t = receiptToText(_r('cash', 100));
    expect(t, contains('Paid: Cash  KES 100'));
    expect(t, isNot(contains('DUE')));
  });
}
