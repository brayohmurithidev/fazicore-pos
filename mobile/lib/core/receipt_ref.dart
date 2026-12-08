// Till-side receipt numbers.
//
// A sale rung up offline cannot ask the server for a number, so each device
// numbers its own receipts: a short device code plus a counter that only ever
// goes up on that device, for example `A3F9-000123`. The server keeps this
// number next to its own order number, so a printed receipt can always be
// found later.

// The 4-character device code: the first four hex digits of the device id.
String deviceCode(String deviceId) {
  final hex = deviceId.replaceAll('-', '').toUpperCase();
  return hex.length >= 4 ? hex.substring(0, 4) : hex.padRight(4, '0');
}

// `A3F9-000123` for device `a3f9…` and counter 123.
String formatReceiptRef(String deviceId, int counter) =>
    '${deviceCode(deviceId)}-${counter.toString().padLeft(6, '0')}';
