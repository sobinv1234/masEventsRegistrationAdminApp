import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { NgForm } from '@angular/forms';
import { XmasNewyearRegistration } from './xmasnewyear-registration';

describe('XmasNewyearRegistration', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [XmasNewyearRegistration],
      providers: [provideZonelessChangeDetection()],
    }).compileComponents();
  });

  it('looks up member details automatically on blur without lookup buttons', () => {
    const fixture = TestBed.createComponent(XmasNewyearRegistration);
    const component = fixture.componentInstance;
    component.memberId = '239';
    const memberLookup = spyOn(component, 'lookupMemberById').and.resolveTo();
    const phoneLookup = spyOn(component, 'lookupMembershipByPhone').and.resolveTo();
    fixture.detectChanges();

    fixture.nativeElement.querySelector('[name="memberId"]')
      .dispatchEvent(new Event('blur'));
    fixture.nativeElement.querySelector('[name="mobileNumber"]')
      .dispatchEvent(new Event('blur'));

    expect(memberLookup).toHaveBeenCalled();
    expect(phoneLookup).toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('.lookup-button')).toBeNull();
  });

  it('fills member name and email from a membership-number lookup', async () => {
    const fixture = TestBed.createComponent(XmasNewyearRegistration);
    const component = fixture.componentInstance;
    component.memberId = '239';
    spyOn(globalThis, 'fetch').and.resolveTo(
      new Response(JSON.stringify({
        names: ['Member Name'],
        memberName: 'Member Name',
        email: 'member@example.test',
        renewed: true,
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await component.lookupMemberById();

    expect(component.fullName).toBe('Member Name');
    expect(component.email).toBe('member@example.test');
  });

  it('shows a useful message when a lookup endpoint returns an HTML 404 page', async () => {
    const component =
      TestBed.createComponent(XmasNewyearRegistration).componentInstance;
    component.memberId = '239';
    spyOn(globalThis, 'fetch').and.resolveTo(
      new Response('The page could not be found.', {
        status: 404,
        headers: { 'Content-Type': 'text/plain' },
      }),
    );

    await component.lookupMemberById();

    expect(component.membershipLookupMessage).toContain(
      'unexpected response (HTTP 404)',
    );
    expect(component.membershipLookupMessage).not.toContain('Unexpected token');
  });

  it('requires a membership selection when a phone matches several members', async () => {
    const fixture = TestBed.createComponent(XmasNewyearRegistration);
    const component = fixture.componentInstance;
    component.memberId = 'old-id';
    component.mobileNumber = '07123456789';
    spyOn(globalThis, 'fetch').and.resolveTo(
      new Response(JSON.stringify({
        matches: [
          {
            membershipNumber: '239',
            names: ['First Member'],
            membershipHolderName: 'First Member',
            email: 'first@example.test',
          },
          {
            membershipNumber: '240',
            names: ['Second Member'],
            membershipHolderName: 'Second Member',
            email: 'second@example.test',
          },
        ],
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await component.lookupMembershipByPhone();

    expect(component.memberId).toBe('old-id');
    expect(component.phoneMatches.length).toBe(2);
    expect(component.showPhoneMembershipOptions).toBeTrue();
    component.selectPhoneMembership('240');
    expect(component.memberId).toBe('240');
    expect(component.fullName).toBe('Second Member');
    expect(component.email).toBe('second@example.test');
  });

  it('keeps entered membership details when phone lookup finds no records', async () => {
    const fixture = TestBed.createComponent(XmasNewyearRegistration);
    const component = fixture.componentInstance;
    component.memberId = '239';
    component.fullName = 'Member Name';
    component.mobileNumber = '07123456789';
    component.email = 'member@example.test';
    spyOn(globalThis, 'fetch').and.resolveTo(
      new Response(JSON.stringify({
        message: 'No member found for that mobile number.',
      }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await component.lookupMembershipByPhone();

    expect(component.memberId).toBe('239');
    expect(component.fullName).toBe('Member Name');
    expect(component.email).toBe('member@example.test');
  });

  it('submits the membership number as the registration key', async () => {
    const fixture = TestBed.createComponent(XmasNewyearRegistration);
    const component = fixture.componentInstance;
    component.memberId = '239';
    component.fullName = 'Member Name';
    component.mobileNumber = '07123456789';
    component.email = 'member@example.test';
    component.paidAttendees = 2;
    component.childrenUnder5 = 0;
    component.paymentReference = 'TRANSFER-123';
    component.paymentConfirmed = true;
    fixture.detectChanges();
    await fixture.whenStable();
    const form = fixture.debugElement.query(By.directive(NgForm)).injector.get(NgForm);
    const fetchSpy = spyOn(globalThis, 'fetch').and.resolveTo(
      new Response(JSON.stringify({ message: 'Registration received.' }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await component.submitRegistration(form);

    expect(component.submissionSuccess).toBeTrue();
    expect(JSON.parse(fetchSpy.calls.mostRecent().args[1]?.body as string)).toEqual(
      jasmine.objectContaining({ memberId: '239' }),
    );
  });

  it('prevents resubmission when the server saved the registration but email notification failed', async () => {
    const fixture = TestBed.createComponent(XmasNewyearRegistration);
    const component = fixture.componentInstance;
    component.memberId = '239';
    component.fullName = 'Member Name';
    component.mobileNumber = '07123456789';
    component.email = 'member@example.test';
    component.paidAttendees = 2;
    component.paymentReference = 'TRANSFER-123';
    component.paymentConfirmed = true;
    fixture.detectChanges();
    await fixture.whenStable();
    const form = fixture.debugElement.query(By.directive(NgForm)).injector.get(NgForm);
    spyOn(globalThis, 'fetch').and.resolveTo(
      new Response(JSON.stringify({
        message: 'Your registration was saved, but MAS could not be notified by email.',
        registrationSaved: true,
      }), {
        status: 502,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await component.submitRegistration(form);
    fixture.detectChanges();

    expect(component.registrationSaved).toBeTrue();
    expect(fixture.nativeElement.querySelector('button[type="submit"]').disabled).toBeTrue();
    expect(component.errorMessage).toContain('could not be notified by email');
  });
});
