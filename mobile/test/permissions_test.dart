import 'package:flutter_test/flutter_test.dart';
import 'package:fazipos_mobile/features/auth/auth_models.dart';
import 'package:fazipos_mobile/features/auth/permissions.dart';

AppUser u(String role) => AppUser(id: 1, orgId: 1, name: 'x', role: role);

void main() {
  screenTests();
  test('admin always allowed, defaults apply', () {
    const p = OrgPermissions.defaults;
    expect(p.allows('admin', 'apply_discounts'), true);
    expect(p.allows('cashier', 'manage_inventory'), false);
    expect(p.allows('stock', 'apply_discounts'), false);
  });

  test('owner can switch off stock access for managers but not grant it to cashiers', () {
    final p = OrgPermissions.fromJson({
      'manager': {'manage_inventory': false},
      'cashier': {'manage_inventory': true},
    });
    expect(Caps(u('manager'), p).canManageInventory, false);
    expect(Caps(u('cashier'), p).canManageInventory, false);
    expect(Caps(u('stock'), p).canManageInventory, true);
  });

  test('cashier discount limit and switch', () {
    expect(Caps(u('cashier'), OrgPermissions.defaults).discountLimit, 10);
    expect(Caps(u('manager'), OrgPermissions.defaults).discountLimit, null);
    final off = OrgPermissions.fromJson({'cashier': {'apply_discounts': false}});
    expect(Caps(u('cashier'), off).canDiscount, false);
    final noPin = OrgPermissions.fromJson({'pos': {'require_manager_pin': false}});
    expect(Caps(u('cashier'), noPin).discountLimit, null);
  });
}

void screenTests() {
  test('selling, reports and price switches', () {
    final p = OrgPermissions.fromJson({
      'cashier': {'process_sales': false},
      'manager': {'view_reports': false, 'edit_prices': false},
    });
    expect(Caps(u('cashier'), p).canSell, false);
    expect(Caps(u('manager'), p).canSeeManagerReports, false);
    expect(Caps(u('manager'), p).canEditPrices, false);
    expect(Caps(u('admin'), p).canSeeManagerReports, true);
    expect(Caps(u('stock'), p).canSeeManagerReports, true); // stock keeps its stock report
    expect(Caps(u('manager'), OrgPermissions.defaults).canEditPrices, true);
  });
}
