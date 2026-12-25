import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { PublicHome } from './public-home';

describe('PublicHome', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [PublicHome],
      providers: [provideZonelessChangeDetection(), provideRouter([])],
    }).compileComponents();
  });

  it('shows public form links and separate committee tools', () => {
    const fixture = TestBed.createComponent(PublicHome);
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    const formLinks = Array.from(root.querySelectorAll('.forms-grid a'));
    const committeeLinks = Array.from(root.querySelectorAll('.committee-grid a'));

    expect(formLinks).toHaveSize(5);
    expect(formLinks.map((link) => link.getAttribute('href'))).toEqual([
      '/new-membership',
      '/board-games',
      '/christmas-new-year',
      '/membership-renewal',
      '/contact-details',
    ]);
    expect(committeeLinks.map((link) => link.getAttribute('href'))).toEqual([
      '/admin/board-games',
      '/admin/christmas-new-year',
      '/admin/renewals',
      '/admin/contact-details',
    ]);
  });

  it('lists all twelve requested events and marks dates still to be confirmed', () => {
    const fixture = TestBed.createComponent(PublicHome);
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    const eventRows = root.querySelectorAll('.event-list li');

    expect(eventRows).toHaveSize(12);
    expect(root.querySelectorAll('.event-status:not(.confirmed)')).toHaveSize(8);
    expect(root.textContent).toContain('Saturday, 28 November 2026');
    expect(root.textContent).toContain('Saturday, 9 January 2027');
    expect(root.textContent).toContain('Executive Committee Handover');
  });
});
