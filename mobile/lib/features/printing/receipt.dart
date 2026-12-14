import 'package:esc_pos_utils_plus/esc_pos_utils_plus.dart';
import 'package:intl/intl.dart';
import '../../core/qty.dart';

final _money = NumberFormat('#,##0', 'en_KE');
String _m(num v) => _money.format(v);
final _dt = DateFormat('d MMM yyyy, h:mm a');

class ReceiptLine {
  final String name;
  final double qty;
  final num unitPrice;
  final num lineTotal;
  const ReceiptLine(this.name, this.qty, this.unitPrice, this.lineTotal);
}

class Receipt {
  final String shopName;
  final String address;
  final String phone;
  final String email;
  final String kraPin;
  final String vatNumber;
  final String footer;
  final String? ref;
  final String? cashier;
  final DateTime dateTime;
  final List<ReceiptLine> items;
  final num subtotal;
  final num discount;
  final num total;
  final String paymentMethod;
  final num amountPaid;
  final num change;
  final String? customerName;

  /// What the customer still owes on this sale (a credit sale, or only part paid).
  num get due => (total - amountPaid) > 0 ? total - amountPaid : 0;
  bool get onCredit => paymentMethod == 'credit' || due > 0;

  const Receipt({
    required this.shopName,
    this.address = '',
    this.phone = '',
    this.email = '',
    this.kraPin = '',
    this.vatNumber = '',
    this.footer = 'Thank you!',
    this.ref,
    this.cashier,
    required this.dateTime,
    required this.items,
    required this.subtotal,
    this.discount = 0,
    required this.total,
    required this.paymentMethod,
    required this.amountPaid,
    this.change = 0,
    this.customerName,
  });
}

/// Split [text] between words so no line is longer than [max]. A word longer than [max] is cut.
List<String> wrapWords(String text, int max) {
  final lines = <String>[];
  var cur = '';
  for (var word in text.trim().split(RegExp(r'\s+'))) {
    if (word.isEmpty) continue;
    while (word.length > max) {
      if (cur.isNotEmpty) {
        lines.add(cur);
        cur = '';
      }
      lines.add(word.substring(0, max));
      word = word.substring(max);
    }
    if (cur.isEmpty) {
      cur = word;
    } else if (cur.length + 1 + word.length <= max) {
      cur = '$cur $word';
    } else {
      lines.add(cur);
      cur = word;
    }
  }
  if (cur.isNotEmpty) lines.add(cur);
  return lines;
}

/// Render a receipt to ESC/POS bytes for [paperMm] (58 or 80).
Future<List<int>> buildReceiptBytes(Receipt r, {int paperMm = 80}) async {
  final profile = await CapabilityProfile.load();
  final g = Generator(paperMm == 58 ? PaperSize.mm58 : PaperSize.mm80, profile);
  var bytes = <int>[];

  // The shop name prints double size, which holds half as many characters as a normal line
  // (16 on 58mm paper). A longer name is split between words onto two or three big lines
  // instead of letting one letter spill onto the next line. A single very long word is
  // printed tall but not wide so it still fits.
  final cols = paperMm == 58 ? 32 : 48;
  final nameLines = wrapWords(r.shopName, cols ~/ 2);
  if (nameLines.length <= 3 && nameLines.every((l) => l.length <= cols ~/ 2)) {
    for (final line in nameLines) {
      bytes += g.text(line,
          styles: const PosStyles(
              align: PosAlign.center, bold: true, height: PosTextSize.size2, width: PosTextSize.size2));
    }
  } else {
    for (final line in wrapWords(r.shopName, cols)) {
      bytes += g.text(line,
          styles: const PosStyles(
              align: PosAlign.center, bold: true, height: PosTextSize.size2, width: PosTextSize.size1));
    }
  }
  if (r.address.isNotEmpty) {
    bytes += g.text(r.address, styles: const PosStyles(align: PosAlign.center));
  }
  if (r.phone.isNotEmpty) {
    bytes += g.text('Tel: ${r.phone}', styles: const PosStyles(align: PosAlign.center));
  }
  if (r.email.isNotEmpty) {
    bytes += g.text(r.email, styles: const PosStyles(align: PosAlign.center));
  }
  if (r.kraPin.isNotEmpty) {
    bytes += g.text('PIN: ${r.kraPin}', styles: const PosStyles(align: PosAlign.center));
  }
  if (r.vatNumber.isNotEmpty) {
    bytes += g.text('VAT: ${r.vatNumber}', styles: const PosStyles(align: PosAlign.center));
  }
  bytes += g.hr();
  bytes += g.text(_dt.format(r.dateTime));
  if (r.ref != null && r.ref!.isNotEmpty) bytes += g.text('Receipt: ${r.ref}');
  if (r.cashier != null && r.cashier!.isNotEmpty) bytes += g.text('Served by: ${r.cashier}');
  bytes += g.hr();

  for (final it in r.items) {
    bytes += g.row([
      PosColumn(text: it.name, width: 5),
      PosColumn(text: 'x${fmtQty(it.qty)}', width: 3, styles: const PosStyles(align: PosAlign.center)),
      PosColumn(text: _m(it.lineTotal), width: 4, styles: const PosStyles(align: PosAlign.right)),
    ]);
  }

  bytes += g.hr();
  if (r.discount > 0) {
    bytes += g.row([
      PosColumn(text: 'Subtotal', width: 8),
      PosColumn(text: _m(r.subtotal), width: 4, styles: const PosStyles(align: PosAlign.right)),
    ]);
    bytes += g.row([
      PosColumn(text: 'Discount', width: 8),
      PosColumn(text: '-${_m(r.discount)}', width: 4, styles: const PosStyles(align: PosAlign.right)),
    ]);
  }
  bytes += g.row([
    PosColumn(text: 'TOTAL', width: 6, styles: const PosStyles(bold: true, height: PosTextSize.size2)),
    PosColumn(
        text: 'KES ${_m(r.total)}',
        width: 6,
        styles: const PosStyles(align: PosAlign.right, bold: true, height: PosTextSize.size2)),
  ]);
  bytes += g.hr();

  if (r.onCredit) {
    bytes += g.text('SOLD ON CREDIT', styles: const PosStyles(align: PosAlign.center, bold: true));
    if (r.amountPaid > 0) bytes += g.text('Paid now: KES ${_m(r.amountPaid)}');
    bytes += g.text('AMOUNT DUE: KES ${_m(r.due)}', styles: const PosStyles(bold: true));
  } else {
    bytes += g.text('Paid: ${_method(r.paymentMethod)}  KES ${_m(r.amountPaid)}');
  }
  if (r.change > 0) bytes += g.text('Change: KES ${_m(r.change)}');
  if (r.customerName != null && r.customerName!.isNotEmpty) {
    bytes += g.text('Customer: ${r.customerName}');
  }

  bytes += g.feed(1);
  if (r.footer.isNotEmpty) {
    bytes += g.text(r.footer, styles: const PosStyles(align: PosAlign.center, bold: true));
  }
  bytes += g.feed(2);
  bytes += g.cut();
  return bytes;
}

String _method(String m) => switch (m) {
      'cash' => 'Cash',
      'mpesa' => 'M-Pesa',
      'credit' => 'Credit',
      'mpesa_cash' => 'M-Pesa + Cash',
      _ => m,
    };

/// Plain-text rendering of a receipt, for sharing via WhatsApp/email/etc.
String receiptToText(Receipt r) {
  final b = StringBuffer();
  b.writeln(r.shopName);
  if (r.address.isNotEmpty) b.writeln(r.address);
  if (r.phone.isNotEmpty) b.writeln('Tel: ${r.phone}');
  if (r.email.isNotEmpty) b.writeln(r.email);
  if (r.kraPin.isNotEmpty) b.writeln('PIN: ${r.kraPin}');
  if (r.vatNumber.isNotEmpty) b.writeln('VAT: ${r.vatNumber}');
  b.writeln('—————————————');
  b.writeln(_dt.format(r.dateTime));
  if (r.ref != null && r.ref!.isNotEmpty) b.writeln('Receipt: ${r.ref}');
  if (r.cashier != null && r.cashier!.isNotEmpty) b.writeln('Served by: ${r.cashier}');
  b.writeln('—————————————');
  for (final it in r.items) {
    b.writeln('${it.name}  x${fmtQty(it.qty)}   KES ${_m(it.lineTotal)}');
  }
  b.writeln('—————————————');
  if (r.discount > 0) b.writeln('Discount: -KES ${_m(r.discount)}');
  b.writeln('TOTAL: KES ${_m(r.total)}');
  if (r.onCredit) {
    b.writeln('SOLD ON CREDIT');
    if (r.amountPaid > 0) b.writeln('Paid now: KES ${_m(r.amountPaid)}');
    b.writeln('AMOUNT DUE: KES ${_m(r.due)}');
  } else {
    b.writeln('Paid: ${_method(r.paymentMethod)}  KES ${_m(r.amountPaid)}');
  }
  if (r.change > 0) b.writeln('Change: KES ${_m(r.change)}');
  if (r.customerName != null && r.customerName!.isNotEmpty) b.writeln('Customer: ${r.customerName}');
  if (r.footer.isNotEmpty) {
    b.writeln('—————————————');
    b.writeln(r.footer);
  }
  return b.toString();
}
