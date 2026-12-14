/// Kenyan numbers shown as +254 707 750 879; anything else is returned as typed.
String formatPhone(String? raw) {
  if (raw == null || raw.trim().isEmpty) return '';
  final digits = raw.replaceAll(RegExp(r'\D'), '');
  String? n;
  if (digits.startsWith('254') && digits.length == 12) {
    n = digits.substring(3);
  } else if (digits.startsWith('0') && digits.length == 10) {
    n = digits.substring(1);
  } else if ((digits.startsWith('7') || digits.startsWith('1')) && digits.length == 9) {
    n = digits;
  }
  if (n == null) return raw;
  return '+254 ${n.substring(0, 3)} ${n.substring(3, 6)} ${n.substring(6)}';
}

/// "1 product" / "3 products".
String plural(int n, String one, [String? many]) => '$n ${n == 1 ? one : (many ?? '${one}s')}';

/// "head manager" -> "Head manager".
String capFirst(String s) {
  final t = s.replaceAll('_', ' ');
  return t.isEmpty ? t : t[0].toUpperCase() + t.substring(1);
}
