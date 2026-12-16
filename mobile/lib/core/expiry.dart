/// Expiry dates, kept simple: a product has one date, as 'yyyy-MM-dd'.
library;

/// Whole days from today to [date] (negative = already expired). Null when no date.
int? daysToExpiry(String? date, [DateTime? now]) {
  if (date == null || date.length < 10) return null;
  final d = DateTime.tryParse(date.substring(0, 10));
  if (d == null) return null;
  final n = now ?? DateTime.now();
  final today = DateTime(n.year, n.month, n.day);
  return DateTime(d.year, d.month, d.day).difference(today).inDays;
}

/// Products closer to expiry than this are flagged.
const expirySoonDays = 30;

/// Short label for a tile or row, or null when nothing needs saying.
String? expiryLabel(String? date, [DateTime? now]) {
  final d = daysToExpiry(date, now);
  if (d == null) return null;
  if (d < 0) return 'Expired';
  if (d == 0) return 'Expires today';
  if (d <= expirySoonDays) return 'Expires in $d day${d == 1 ? '' : 's'}';
  return null;
}
