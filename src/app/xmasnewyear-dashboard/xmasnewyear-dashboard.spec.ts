import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AdminSession } from '../admin-dashboard/admin-session';
import { XmasNewyearDashboard } from './xmasnewyear-dashboard';

describe('XmasNewyearDashboard', () => {
  afterEach(() => {
    sessionStorage.removeItem('mas-admin-session-token');
  });

  beforeEach(async () => {
    sessionStorage.removeItem('mas-admin-session-token');
    await TestBed.configureTestingModule({
      imports: [XmasNewyearDashboard],
      providers: [provideZonelessChangeDetection(), provideRouter([])],
    }).compileComponents();
  });

  it('maps server membership IDs into the dashboard records', async () => {
    TestBed.inject(AdminSession).authorization = `Bearer ${createTestJwt()}`;
    const fetchSpy = spyOn(globalThis, 'fetch').and.callFake(() =>
      Promise.resolve(new Response(JSON.stringify([
        {
          id: 'registration-id',
          eventId: 'christmas-new-year-2027',
          createdAt: '2026-12-01T10:00:00.000Z',
          membershipId: '239',
          fullName: 'Test Member',
          mobileNumber: '07123456789',
          email: 'member@example.test',
          paidAttendees: 2,
          childrenUnder5: 1,
          paymentReference: 'TRANSFER-123',
          paymentConfirmed: true,
          amountDuePence: 4000,
          amountReceivedPence: 2000,
          paymentVerified: false,
          verifiedAt: null,
        },
      ]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })),
    );
    const fixture = TestBed.createComponent(XmasNewyearDashboard);
    fixture.detectChanges();
    await fixture.componentInstance.loadRegistrations();
    await fixture.whenStable();

    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/admin/christmas-registration',
      jasmine.objectContaining({ method: 'GET' }),
    );
    expect(fixture.componentInstance.registrations).toEqual([
      jasmine.objectContaining({
        memberId: '239',
        fullName: 'Test Member',
        amountReceived: 20,
      }),
    ]);
    expect(fixture.nativeElement.textContent).toContain('239');
    expect(fixture.nativeElement.textContent).toContain('Test Member');
  });

  it('matches membership IDs with leading zeros in the search field', () => {
    const component =
      TestBed.createComponent(XmasNewyearDashboard).componentInstance;
    component.registrations = [
      {
        id: 'registration-id',
        memberId: '239',
        fullName: 'Test Member',
        mobileNumber: '07123456789',
        email: 'member@example.test',
        paidAttendees: 1,
        childrenUnder5: 0,
        paymentReference: 'TRANSFER-123',
        amountReceived: 0,
        paymentVerified: false,
        verifiedAt: null,
      },
    ];
    component.searchText = '00239';

    expect(component.filteredRegistrations).toHaveSize(1);
  });

  function createTestJwt(): string {
    const payload = btoa(
      JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 }),
    )
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/g, '');
    return `header.${payload}.signature`;
  }

  it('paginates Christmas registrations and resets the page when filters change', () => {
    const component =
      TestBed.createComponent(XmasNewyearDashboard).componentInstance;
    component.registrations = Array.from({ length: 12 }, (_, index) => ({
      id: `registration-${index + 1}`,
      memberId: String(index + 1),
      fullName: `Member ${index + 1}`,
      mobileNumber: '07123456789',
      email: `member${index + 1}@example.test`,
      paidAttendees: 1,
      childrenUnder5: 0,
      paymentReference: `REF-${index + 1}`,
      amountReceived: 0,
      paymentVerified: false,
      verifiedAt: null,
    }));

    expect(component.totalPages).toBe(2);
    expect(component.paginatedRegistrations).toHaveSize(10);
    expect(component.firstVisibleRegistration).toBe(1);
    expect(component.lastVisibleRegistration).toBe(10);

    component.goToPage(2);
    expect(component.paginatedRegistrations).toHaveSize(2);
    expect(component.firstVisibleRegistration).toBe(11);
    expect(component.lastVisibleRegistration).toBe(12);

    component.searchText = 'Member 1';
    component.onPaginationFilterChanged();
    expect(component.currentPage).toBe(1);
    expect(component.filteredRegistrations).toHaveSize(4);
  });

  it('requires confirmation before deleting all registrations and clears the dashboard on success', async () => {
    const fixture = TestBed.createComponent(XmasNewyearDashboard);
    const component = fixture.componentInstance;
    TestBed.inject(AdminSession).authorization = 'Basic test';
    component.registrations = [
      {
        id: 'registration-id',
        memberId: '239',
        fullName: 'Test Member',
        mobileNumber: '07123456789',
        email: 'member@example.test',
        paidAttendees: 1,
        childrenUnder5: 0,
        paymentReference: 'TRANSFER-123',
        amountReceived: 20,
        paymentVerified: true,
        verifiedAt: null,
      },
    ];
    const fetchSpy = spyOn(globalThis, 'fetch').and.resolveTo(
      new Response(JSON.stringify({ deletedCount: 1 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    component.requestDeleteAll();
    expect(component.showDeleteAllConfirmation).toBeTrue();
    expect(fetchSpy).not.toHaveBeenCalled();

    await component.deleteAllRegistrations();

    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/admin/christmas-registration',
      jasmine.objectContaining({
        method: 'DELETE',
        headers: { Authorization: 'Basic test' },
      }),
    );
    expect(component.registrations).toEqual([]);
    expect(component.showDeleteAllConfirmation).toBeFalse();
  });
});
