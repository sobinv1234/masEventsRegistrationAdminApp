import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { NgForm } from '@angular/forms';
import { NewMembership } from './new-membership';

describe('NewMembership', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [NewMembership],
      providers: [provideZonelessChangeDetection()],
    }).compileComponents();
  });

  it('does not render a link back to the MAS home page', () => {
    const fixture = TestBed.createComponent(NewMembership);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.back-link')).toBeNull();
  });

  it('submits a paid family application with its payment date and all child entries', async () => {
    const fixture = TestBed.createComponent(NewMembership);
    const component = fixture.componentInstance;
    component['email'] = 'applicant@example.test';
    component['membershipType'] = 'family';
    component['paymentStatus'] = 'paid';
    component['paymentDate'] = '2026-12-20';
    component['membershipHolderName'] = 'Applicant Name';
    component['memberAge'] = 40;
    component['postcode'] = 'SO14 1AA';
    component['phone'] = '07123456789';
    component['children'][0] = { name: 'Child One', age: 8 };
    component['consent'] = true;
    fixture.detectChanges();
    await fixture.whenStable();
    const form = fixture.debugElement.query(By.directive(NgForm)).injector.get(NgForm);
    const fetchSpy = spyOn(globalThis, 'fetch').and.resolveTo(
      new Response(JSON.stringify({ message: 'Application submitted.' }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await component['submitApplication'](form);

    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/membership-applications',
      jasmine.objectContaining({ method: 'POST' }),
    );
    expect(JSON.parse(fetchSpy.calls.mostRecent().args[1]?.body as string)).toEqual(
      jasmine.objectContaining({
        membershipType: 'family',
        paymentStatus: 'paid',
        paymentDate: '2026-12-20',
        membershipHolderName: 'Applicant Name',
        children: [
          { name: 'Child One', age: 8 },
          { name: '', age: null },
          { name: '', age: null },
          { name: '', age: null },
        ],
      }),
    );
    expect(component['submitted']).toBeTrue();
  });

  it('does not require or submit a payment date when the applicant will pay later', async () => {
    const fixture = TestBed.createComponent(NewMembership);
    const component = fixture.componentInstance;
    component['email'] = 'applicant@example.test';
    component['membershipType'] = 'individual';
    component['paymentStatus'] = 'pay-after-submission';
    component['membershipHolderName'] = 'Applicant Name';
    component['memberAge'] = 40;
    component['postcode'] = 'SO14 1AA';
    component['phone'] = '07123456789';
    component['consent'] = true;
    fixture.detectChanges();
    await fixture.whenStable();
    const form = fixture.debugElement.query(By.directive(NgForm)).injector.get(NgForm);
    const fetchSpy = spyOn(globalThis, 'fetch').and.resolveTo(
      new Response(JSON.stringify({ message: 'Application submitted.' }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await component['submitApplication'](form);

    expect(fetchSpy).toHaveBeenCalled();
    expect(JSON.parse(fetchSpy.calls.mostRecent().args[1]?.body as string)).toEqual(
      jasmine.objectContaining({
        paymentStatus: 'pay-after-submission',
        paymentDate: null,
      }),
    );
  });
});
