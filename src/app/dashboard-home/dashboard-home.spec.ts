import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { DashboardHome } from './dashboard-home';

describe('DashboardHome', () => {
  afterEach(() => {
    sessionStorage.removeItem('mas-admin-session-token');
  });

  beforeEach(async () => {
    sessionStorage.removeItem('mas-admin-session-token');
    await TestBed.configureTestingModule({
      imports: [DashboardHome],
      providers: [provideZonelessChangeDetection(), provideRouter([])],
    }).compileComponents();
  });

  it('includes the Christmas and New Year admin dashboard in feature links', () => {
    const fixture = TestBed.createComponent(DashboardHome);
    fixture.componentInstance['loggedIn'] = true;
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    const featureLinks = Array.from(
      root.querySelectorAll('.feature-links a'),
    );
    const christmasLink = featureLinks.find((link) =>
      link.textContent?.includes('Christmas & New Year 2027'),
    );

    expect(christmasLink).toBeTruthy();
    expect(christmasLink?.getAttribute('href')).toBe('/admin/christmas-new-year');
  });

  it('shows registration entries as progress against the directory', () => {
    const fixture = TestBed.createComponent(DashboardHome);
    const dashboard = fixture.componentInstance;
    dashboard['loggedIn'] = true;
    dashboard['members'] = [
      { membershipNumber: '20', names: ['Member One'], phones: [], email: '' },
      { membershipNumber: '21', names: ['Member Two'], phones: [], email: '' },
      { membershipNumber: '22', names: ['Member Three'], phones: [], email: '' },
      { membershipNumber: '23', names: ['Member Four'], phones: [], email: '' },
    ];
    dashboard['registrations'] = [
      { membershipNumber: '20' },
      { membershipNumber: '20' },
      { membershipNumber: '21' },
      {},
      {},
    ];
    fixture.detectChanges();

    expect(dashboard['registeredMembershipCount']).toBe(2);
    expect(dashboard['registrationProgress']).toBe(100);
    expect(fixture.nativeElement.querySelector('.progress-percent').textContent.trim())
      .toBe('100%');
    expect(fixture.nativeElement.querySelector('.progress-labels').textContent)
      .toContain('5 registrations');
  });

  it('loads and exports renewal records for the renewed members table', async () => {
    const fixture = TestBed.createComponent(DashboardHome);
    const dashboard = fixture.componentInstance;
    fixture.detectChanges();
    const fetchSpy = spyOn(globalThis, 'fetch').and.resolveTo(
      new Response(JSON.stringify([{
        id: 'renewal-1',
        createdAt: '2026-12-01T10:00:00.000Z',
        membershipNumber: 'MAS-123',
        membershipHolderName: 'Renewed Member',
        membershipType: 'family',
        memberAge: 42,
        email: 'renewed@example.com',
        phone: '07123456789',
        mobileNumber: '07411112222',
        address: '1 Renewal Road',
        postcode: 'SO1 1AA',
        spouseName: 'Renewed Spouse',
        spouseAge: 40,
        spousePhone: '07987654321',
        children: [{ name: 'Renewed Child', age: 12 }],
        otherFamilyMembers: 'Grandparent (70)',
        additionalPhones: 'Uncle: 07000000000',
        consent: true,
      }]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    await dashboard['loadRenewals']({ Authorization: 'Bearer test-token' });

    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/admin/membership-renewals',
      jasmine.objectContaining({
        headers: { Authorization: 'Bearer test-token' },
        cache: 'no-store',
      }),
    );
    expect(dashboard['renewals']).toHaveSize(1);
    expect(dashboard['renewals'][0].membershipHolderName).toBe('Renewed Member');
    expect(dashboard['buildRenewalsCsv']()).toContain(
      '"MAS-123","Renewed Member","Family (£30)"',
    );
    expect(dashboard['buildRenewalsCsv']()).toContain('"Grandparent (70)"');
  });

  it('searches the member directory by name, membership number, phone, and email', () => {
    const fixture = TestBed.createComponent(DashboardHome);
    const dashboard = fixture.componentInstance;
    dashboard['members'] = [
      {
        membershipNumber: '20',
        names: ['Member One', 'Family Member'],
        phones: ['07123456789'],
        email: 'member@example.com',
        address: '1 Test Street',
      },
      { membershipNumber: '21', names: ['Other Member'], phones: [], email: '' },
    ];
    dashboard['searchTerm'] = '071234';
    expect(dashboard['filteredMembers'].map((member) => member.membershipNumber)).toEqual([
      '20',
    ]);

    dashboard['searchTerm'] = 'family member';
    expect(dashboard['filteredMembers'].map((member) => member.membershipNumber)).toEqual([
      '20',
    ]);

    dashboard['searchTerm'] = 'member@example.com';
    expect(dashboard['filteredMembers'].map((member) => member.membershipNumber)).toEqual([
      '20',
    ]);

    dashboard['searchTerm'] = 'test street';
    expect(dashboard['filteredMembers'].map((member) => member.membershipNumber)).toEqual([
      '20',
    ]);
  });

  it('builds an Excel-compatible member CSV with addresses and formula values escaped', () => {
    const dashboard = TestBed.createComponent(DashboardHome).componentInstance;
    dashboard['members'] = [
      {
        membershipNumber: '20',
        names: ['=Formula'],
        phones: ['07123456789'],
        email: 'member@example.com',
        address: '1 Test Street',
      },
    ];

    const csv = dashboard['buildCsv']();

    expect(csv).toContain('"Membership number","Member name(s)","Phone number(s)","Email address","Address"');
    expect(csv).toContain('"20","\'=Formula","07123456789","member@example.com","1 Test Street"');
  });

  it('exports renewal and contact-update form fields including spouse and children', async () => {
    const dashboard = TestBed.createComponent(DashboardHome).componentInstance;
    dashboard['members'] = [
      {
        membershipNumber: '20',
        names: ['Member One'],
        phones: ['07123456789'],
        email: 'renewal@example.com',
        address: 'Renewal address, SO53 2PL',
        addressUpdatedAt: '2026-10-20T10:00:00.000Z',
        renewalDetails: {
          membershipType: 'family',
          membershipHolderName: 'Member One',
          mobileNumber: '07411112222',
          email: 'renewal@example.com',
          address: 'Renewal address',
          memberAge: 42,
          spouseName: 'Renewal Spouse',
          spouseAge: 40,
          children: [{ name: 'Renewal Child', age: 12 }],
          otherFamilyMembers: 'Grandparent (70)',
          postcode: 'SO53 2PL',
          phone: '07123456789',
          spousePhone: '07111222333',
          additionalPhones: 'Uncle: 07999888777',
          consent: true,
        },
      },
    ];
    spyOn(window, 'fetch').and.resolveTo(
      new Response(
        JSON.stringify([
          {
            membershipNumber: '20',
            createdAt: '2026-10-22T10:00:00.000Z',
            name: 'Member One, Updated Spouse',
            phone: '07000000000',
            membershipType: 'family',
            email: 'contact@example.com',
            address: 'Updated address',
            keralaHomeAddress: 'Kerala family home',
            spouseName: 'Updated Spouse',
            spouseAge: 39,
            spousePhone: '07000000001',
            children: [{ name: 'Updated Child', age: 11 }],
            consent: true,
          },
        ]),
      ),
    );

    await dashboard['loadMemberAddresses']({ Authorization: 'Basic test' });
    const csv = dashboard['buildCsv']();

    for (const field of [
      '"Renewal submitted at"',
      '"Renewal membership holder"',
      '"Renewal mobile number"',
      '"Renewal email"',
      '"Renewal address"',
      '"Renewal phone"',
      '"Renewal consent"',
      '"Contact update email"',
      '"Contact update address"',
      '"Kerala home address"',
      '"Contact update membership type"',
      '"Contact update spouse age"',
      '"Contact update children"',
      '"contact@example.com"',
      '"Updated address"',
      '"Kerala family home"',
      '"renewal@example.com"',
      '"Updated Spouse"',
      '"39"',
      '"07000000001"',
      '"Updated Child age 11"',
      '"Grandparent (70)"',
      '"Uncle: 07999888777"',
    ]) {
      expect(csv).toContain(field);
    }
    expect(dashboard['formatRenewalDetails'](dashboard['members'][0])).toContain(
      'Contact update spouse: Updated Spouse (39)',
    );
  });

  it('shows the additional member information supplied in a renewal', () => {
    const fixture = TestBed.createComponent(DashboardHome);
    const dashboard = fixture.componentInstance;
    dashboard['loggedIn'] = true;
    dashboard['members'] = [
      {
        membershipNumber: '20',
        names: ['Member One'],
        phones: ['07123456789'],
        email: 'member@example.com',
        address: '1 Test Street, SO53 2PL',
        renewalDetails: {
          membershipType: 'family',
          memberAge: 40,
          spouseName: 'Family Member',
          spouseAge: 38,
          children: [{ name: 'Child One', age: 10 }],
          otherFamilyMembers: 'Grandparent (65)',
          postcode: 'SO53 2PL',
          spousePhone: '07111222333',
          additionalPhones: 'Uncle: 07222333444',
        },
      },
    ];
    fixture.detectChanges();

    const detailsCell = fixture.nativeElement.querySelector(
      'tbody tr td:nth-child(6)',
    ) as HTMLTableCellElement;
    expect(detailsCell.textContent).toContain('family membership');
    expect(detailsCell.textContent).toContain('Family Member (38)');
    expect(detailsCell.textContent).toContain('Child One (10)');
    expect(detailsCell.textContent).toContain('Grandparent (65)');
  });

  it('shows new applications in the main directory and exports their submitted details', () => {
    const fixture = TestBed.createComponent(DashboardHome);
    const dashboard = fixture.componentInstance;
    dashboard['loggedIn'] = true;
    dashboard['members'] = [
      {
        membershipNumber: '',
        applicationId: 'application-1',
        names: ['New Applicant'],
        phones: ['07123456789'],
        email: 'applicant@example.test',
        address: '1 Test Street, SO14 1AA',
        newMembershipApplication: {
          id: 'application-1',
          createdAt: '2026-12-20T12:00:00.000Z',
          email: 'applicant@example.test',
          membershipType: 'family',
          paymentStatus: 'paid',
          paymentDate: '2026-12-19',
          membershipHolderName: 'New Applicant',
          memberAge: 40,
          spouseName: 'Spouse Name',
          spouseAge: 38,
          children: [
            { name: 'Child One', age: 8 },
            { name: '', age: null },
            { name: '', age: null },
            { name: '', age: null },
          ],
          otherFamilyMembers: 'Grandparent (70)',
          address: '1 Test Street',
          postcode: 'SO14 1AA',
          keralaHomeAddress: 'Kerala Home',
          phone: '07123456789',
          spousePhone: '07987654321',
          additionalPhones: 'Adult child: 07000000000',
          consent: true,
        },
      },
    ];
    fixture.detectChanges();

    expect(dashboard['filteredMembers']).toHaveSize(1);
    expect(dashboard['directoryMemberCount']).toBe(0);
    expect(fixture.nativeElement.textContent).toContain('Pending membership');
    expect(fixture.nativeElement.textContent).toContain('Payment status');
    expect(fixture.nativeElement.textContent).toContain('Paid');
    expect(fixture.nativeElement.textContent).toContain('Kerala Home');
    expect(fixture.nativeElement.textContent).toContain('Kerala Home');

    const csv = dashboard['buildCsv']();
    expect(csv).toContain('"Application payment status"');
    expect(csv).toContain('"Application child 1 name"');
    expect(csv).toContain('"2026-12-19"');
    expect(csv).toContain('"Adult child: 07000000000"');
  });

  it('uses the latest submitted contact address for its membership', async () => {
    const dashboard = TestBed.createComponent(DashboardHome).componentInstance;
    dashboard['members'] = [
      { membershipNumber: '20', names: ['Member One'], phones: [], email: '' },
    ];
    spyOn(window, 'fetch').and.returnValue(
      Promise.resolve(
        new Response(JSON.stringify([
          {
            membershipNumber: '20',
            address: 'Latest address',
            email: 'latest@example.com',
          },
          {
            membershipNumber: '20',
            address: 'Earlier address',
            email: 'earlier@example.com',
          },
        ])),
      ),
    );

    await dashboard['loadMemberAddresses']({ Authorization: 'Basic test' });

    expect(dashboard['members'][0].address).toBe('Latest address');
    expect(dashboard['members'][0].email).toBe('latest@example.com');
  });

  it('preserves renewal details when a contact update leaves those fields blank', async () => {
    const dashboard = TestBed.createComponent(DashboardHome).componentInstance;
    dashboard['members'] = [
      {
        membershipNumber: '20',
        names: ['Member One', 'Existing Spouse'],
        phones: ['07123456789', '07111222333'],
        email: 'renewal@example.com',
        address: 'Renewal address, SO53 2PL',
        addressUpdatedAt: '2026-10-20T12:00:00.000Z',
        renewalDetails: {
          membershipType: 'family',
          mobileNumber: '07411112222',
          memberAge: 42,
          spouseName: 'Existing Spouse',
          spouseAge: 40,
          children: [{ name: 'Existing Child', age: 12 }],
          otherFamilyMembers: 'Grandparent (70)',
          postcode: 'SO53 2PL',
          phone: '07123456789',
          spousePhone: '07111222333',
          additionalPhones: 'Uncle: 07999888777',
          consent: true,
        },
      },
    ];
    spyOn(window, 'fetch').and.resolveTo(
      new Response(
        JSON.stringify([
          {
            membershipNumber: '20',
            createdAt: '2026-10-22T12:00:00.000Z',
            name: 'Member One',
            phone: '07123456789',
            membershipType: 'family',
            email: '',
            address: '',
            spouseName: '',
            spouseAge: null,
            spousePhone: '',
            children: [{ name: '', age: null }],
          },
        ]),
      ),
    );

    await dashboard['loadMemberAddresses']({ Authorization: 'Basic test' });

    expect(dashboard['members'][0].email).toBe('renewal@example.com');
    expect(dashboard['members'][0].address).toBe('Renewal address, SO53 2PL');
    expect(dashboard['members'][0].renewalDetails?.spouseName).toBe('Existing Spouse');
    expect(dashboard['members'][0].renewalDetails?.spouseAge).toBe(40);
    expect(dashboard['members'][0].renewalDetails?.spousePhone).toBe('07111222333');
    expect(dashboard['members'][0].renewalDetails?.children[0]).toEqual({
      name: 'Existing Child',
      age: 12,
    });
  });

  it('keeps the renewal address when no contact-details update exists', async () => {
    const dashboard = TestBed.createComponent(DashboardHome).componentInstance;
    dashboard['members'] = [
      {
        membershipNumber: '20',
        names: ['Member One'],
        phones: [],
        email: '',
        address: 'Renewal address, SO53 2PL',
      },
    ];
    spyOn(window, 'fetch').and.returnValue(
      Promise.resolve(new Response(JSON.stringify([]))),
    );

    await dashboard['loadMemberAddresses']({ Authorization: 'Basic test' });

    expect(dashboard['members'][0].address).toBe('Renewal address, SO53 2PL');
  });

  it('preserves populated contact fields when a newer update leaves them blank', async () => {
    const dashboard = TestBed.createComponent(DashboardHome).componentInstance;
    dashboard['members'] = [
      {
        membershipNumber: '20',
        names: ['Member One'],
        phones: [],
        email: '',
        address: '',
      },
    ];
    spyOn(window, 'fetch').and.returnValue(
      Promise.resolve(
        new Response(JSON.stringify([
          {
            membershipNumber: '20',
            createdAt: '2026-10-22T12:00:00.000Z',
            name: 'Member One',
            phone: '07123456789',
            membershipType: 'family',
            email: '',
            address: '',
            keralaHomeAddress: '',
            spouseName: '',
            spouseAge: null,
            spousePhone: '',
            children: [{ name: '', age: null }],
          },
          {
            membershipNumber: '20',
            createdAt: '2026-10-20T12:00:00.000Z',
            name: 'Member One',
            phone: '07123456789',
            membershipType: 'family',
            email: 'member@example.com',
            address: 'Home address',
            keralaHomeAddress: 'Kerala home',
            spouseName: 'Spouse',
            spouseAge: 38,
            spousePhone: '07111222333',
            children: [{ name: 'Child', age: 9 }],
          },
        ])),
      ),
    );

    await dashboard['loadMemberAddresses']({ Authorization: 'Basic test' });

    const member = dashboard['members'][0];
    expect(member.email).toBe('member@example.com');
    expect(member.address).toBe('Home address');
    expect(member.contactDetails?.keralaHomeAddress).toBe('Kerala home');
    expect(member.renewalDetails?.spouseName).toBe('Spouse');
    expect(member.renewalDetails?.spouseAge).toBe(38);
    expect(member.renewalDetails?.spousePhone).toBe('07111222333');
    expect(member.renewalDetails?.children[0]).toEqual({ name: 'Child', age: 9 });
  });

  it('keeps a newer renewal address instead of an older contact-details address', async () => {
    const dashboard = TestBed.createComponent(DashboardHome).componentInstance;
    dashboard['members'] = [
      {
        membershipNumber: '20',
        names: ['Member One'],
        phones: [],
        email: 'renewal@example.com',
        address: 'Latest renewal address',
        addressUpdatedAt: '2026-10-22T12:00:00.000Z',
      },
    ];
    spyOn(window, 'fetch').and.returnValue(
      Promise.resolve(
        new Response(JSON.stringify([
          {
            membershipNumber: '20',
            address: 'Old contact address',
            email: 'old-contact@example.com',
            createdAt: '2026-10-20T12:00:00.000Z',
          },
        ])),
      ),
    );

    await dashboard['loadMemberAddresses']({ Authorization: 'Basic test' });

    expect(dashboard['members'][0].address).toBe('Latest renewal address');
    expect(dashboard['members'][0].email).toBe('renewal@example.com');
  });

  it('includes the full event calendar and registration navigation', () => {
    const fixture = TestBed.createComponent(DashboardHome);
    const dashboard = fixture.componentInstance;
    dashboard['loggedIn'] = true;
    fixture.detectChanges();

    expect(dashboard['events'].length).toBe(12);
    expect(fixture.nativeElement.querySelector('a[routerlink="/admin/board-games"]'))
      .not.toBeNull();
    expect(fixture.nativeElement.querySelector('.download-button')).not.toBeNull();
  });
});
