// Quantities (stock levels, cart lines, sale lines) can be fractional so a
// shop can sell by the kilo or litre. The server keeps three decimals and
// sends whole numbers as plain integers, so parsing accepts either.

/// Reads a quantity from JSON (int, double or numeric string), rounded to
/// three decimals like the server.
double parseQty(Object? value) {
  final n = value is num ? value.toDouble() : double.tryParse('${value ?? ''}'.trim()) ?? 0;
  return _round3(n);
}

double _round3(double v) => (v * 1000).roundToDouble() / 1000;

/// `5` for whole quantities, otherwise up to three decimals with trailing
/// zeros trimmed: `2.5`, `0.125`.
String fmtQty(num value) {
  final v = _round3(value.toDouble());
  if (v == v.truncateToDouble()) return v.toInt().toString();
  return v.toStringAsFixed(3).replaceFirst(RegExp(r'0+$'), '').replaceFirst(RegExp(r'\.$'), '');
}

/// What to put in an API body: a whole number stays an int (`3`, not `3.0`).
num qtyForJson(num value) {
  final v = _round3(value.toDouble());
  return v == v.truncateToDouble() ? v.toInt() : v;
}

/// Units that are measured, not counted. These products accept a typed-in
/// quantity such as 2.5.
const _measuredUnits = {
  'kg', 'kgs', 'kilo', 'kilos', 'kilogram', 'kilograms',
  'g', 'gm', 'gram', 'grams',
  'l', 'lt', 'ltr', 'ltrs', 'litre', 'litres', 'liter', 'liters',
  'ml', 'm', 'meter', 'meters', 'metre', 'metres', 'cm', 'lb', 'lbs',
};

bool isMeasuredUnit(String? unit) => _measuredUnits.contains((unit ?? '').trim().toLowerCase());
