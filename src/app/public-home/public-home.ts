import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';

type PublicLink = {
  icon: string;
  title: string;
  description: string;
  route: string;
};

type CalendarEvent = {
  name: string;
  date: string;
  toBeConfirmed?: boolean;
};

const publicForms: PublicLink[] = [
  {
    icon: 'NM',
    title: 'New membership form',
    description: 'Apply to become a MAS member.',
    route: '/new-membership',
  },
  {
    icon: 'BG',
    title: 'Board Games Day registration',
    description: 'Register a participant for Board Games Day.',
    route: '/board-games',
  },
  {
    icon: '🎄',
    title: 'Christmas & New Year registration',
    description: 'Register your family for the celebration.',
    route: '/christmas-new-year',
  },
  {
    icon: 'MR',
    title: 'Membership renewal',
    description: 'Submit your 2026–27 membership renewal.',
    route: '/membership-renewal',
  },
  {
    icon: 'CD',
    title: 'Update contact details',
    description: 'Send the committee your latest member details.',
    route: '/contact-details',
  },
];

const committeeTools: PublicLink[] = [
  {
    icon: 'BG',
    title: 'Board Games',
    description: 'Registrations, filters, exports, and records.',
    route: '/admin/board-games',
  },
  {
    icon: '🎄',
    title: 'Christmas & New Year 2027',
    description: 'Family registrations, headcount, and payments.',
    route: '/admin/christmas-new-year',
  },
  {
    icon: 'MR',
    title: 'Membership renewals',
    description: 'Review and manage renewal submissions.',
    route: '/admin/renewals',
  },
  {
    icon: 'CD',
    title: 'Contact details Update',
    description: 'Review member detail updates.',
    route: '/admin/contact-details',
  },
];

const events: CalendarEvent[] = [
  { name: 'Board Games Day', date: 'Saturday, 28 November 2026' },
  { name: 'Christmas & New Year Celebration', date: 'Saturday, 9 January 2027' },
  { name: 'Badminton Tournament', date: 'Saturday, 16 January 2027' },
  { name: 'Volleyball Tournament', date: 'Saturday, 20 February 2027' },
  { name: 'Football Tournament', date: 'To be confirmed', toBeConfirmed: true },
  { name: 'Family Outing', date: 'To be confirmed', toBeConfirmed: true },
  { name: 'Nurses Day & Women’s Day', date: 'To be confirmed', toBeConfirmed: true },
  { name: 'Sports Day', date: 'To be confirmed', toBeConfirmed: true },
  { name: 'Family Day', date: 'To be confirmed', toBeConfirmed: true },
  { name: 'Cricket Tournament', date: 'To be confirmed', toBeConfirmed: true },
  { name: 'Grand Onam Celebration', date: 'To be confirmed', toBeConfirmed: true },
  { name: 'Executive Committee Handover', date: 'To be confirmed', toBeConfirmed: true },
];

@Component({
  selector: 'app-public-home',
  imports: [RouterLink],
  templateUrl: './public-home.html',
  styleUrl: './public-home.scss',
})
export class PublicHome {
  protected readonly publicForms = publicForms;
  protected readonly committeeTools = committeeTools;
  protected readonly events = events;
}
