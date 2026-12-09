import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import {RouterLink} from '@angular/router';
import {AdminSession} from '../admin-dashboard/admin-session';

interface FamilyRegistration {
  memberId: string;
  fullName: string;
  paidAttendees: number;
  childrenUnder5: number;
  paymentReference: string;
  amountReceived: number;
  paymentVerified: boolean;
}

@Component({
  selector: 'app-xmasnewyear-dashboard',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './xmasnewyear-dashboard.html',
  styleUrls: ['./xmasnewyear-dashboard.scss']
})
export class XmasNewyearDashboard {
    private readonly adminSession = inject(AdminSession)
    get loggedIn(): boolean {
        return
        this.adminSession.isAuthenticated;
    }
    signout(): void {
        this.adminSession.signOut();
    }

  readonly ticketPrice = 20;

  searchText = '';
  statusFilter = 'all';

  // Temporary dummy data for development

  registrations: FamilyRegistration[] = [
    {
      memberId: 'MAS001',
      fullName: 'Sample Family A',
      paidAttendees: 3,
      childrenUnder5: 1,
      paymentReference: 'TEST001',
      amountReceived: 60,
      paymentVerified: true
    },
    {
      memberId: 'MAS002',
      fullName: 'Sample Family B',
      paidAttendees: 2,
      childrenUnder5: 0,
      paymentReference: 'TEST002',
      amountReceived: 0,
      paymentVerified: false
    },
    {
      memberId: 'MAS003',
      fullName: 'Sample Family C',
      paidAttendees: 4,
      childrenUnder5: 1,
      paymentReference: 'TEST003',
      amountReceived: 40,
      paymentVerified: false
    }
  ];

  getExpectedAmount(r: FamilyRegistration): number {
    return r.paidAttendees * this.ticketPrice;
  }

  getHeadcount(r: FamilyRegistration): number {
    return r.paidAttendees + r.childrenUnder5;
  }

  isConfirmed(r: FamilyRegistration): boolean {
    return r.paymentVerified &&
      r.amountReceived >= this.getExpectedAmount(r);
  }
  updatePaymentAmount(
  r: FamilyRegistration,
  amount: number | null
): void {

  if (amount === null ||
      !Number.isFinite(amount) ||
      amount < 0) {
    r.amountReceived = 0;
  } else {
    r.amountReceived = Math.round(amount * 100) / 100;
  }

  // Reset verification whenever payment is edited
  r.paymentVerified = false;
}

verifyPayment(
  r: FamilyRegistration,
  verified: boolean
): void {

  r.paymentVerified =
    verified && r.amountReceived > 0;
}


  get totalFamilies(): number {
    return this.registrations.length;
  }

  get totalHeadcount(): number {
    return this.registrations.reduce(
      (sum, r) => sum + this.getHeadcount(r), 0
    );
  }

  get totalChildrenUnder5(): number {
    return this.registrations.reduce(
      (sum, r) => sum + r.childrenUnder5, 0
    );
  }

  get confirmedHeadcount(): number {
    return this.registrations
      .filter(r => this.isConfirmed(r))
      .reduce(
        (sum, r) => sum + this.getHeadcount(r), 0
      );
  }

  get expectedIncome(): number {
    return this.registrations.reduce(
      (sum, r) => sum + this.getExpectedAmount(r), 0
    );
  }

  get receivedIncome(): number {
    return this.registrations.reduce(
      (sum, r) => sum + r.amountReceived, 0
    );
  }

  get verifiedIncome(): number {
    return this.registrations
      .filter(r => r.paymentVerified)
      .reduce(
        (sum, r) => sum + r.amountReceived, 0
      );
  }

  get outstandingAmount(): number {
    return this.registrations.reduce(
      (sum, r) => sum + Math.max(
        0, this.getExpectedAmount(r) - r.amountReceived
      ), 0
    );
  }

  get pendingFamilies(): number {
    return this.registrations.filter(
      r => !this.isConfirmed(r)
    ).length;
  }

  get filteredRegistrations(): FamilyRegistration[] {

    const search = this.searchText.trim().toLowerCase();

    return this.registrations.filter(r => {

      const matchesSearch =
        r.memberId.toLowerCase().includes(search) ||
        r.fullName.toLowerCase().includes(search);

      const matchesStatus =
        this.statusFilter === 'all' ||
        (this.statusFilter === 'verified' &&
          this.isConfirmed(r)) ||
        (this.statusFilter === 'pending' &&
          !this.isConfirmed(r));

      return matchesSearch && matchesStatus;
    });
  }
private escapeCsv(value: string | number): string {

  let text = String(value);

  // Protect against spreadsheet formula injection
  if (/^[\s]*[=+\-@]/.test(text)) {
    text = "'" + text;
  }

  return '"' + text.replace(/"/g, '""') + '"';
}

downloadCSV(): void {

  const headers = [
    'Membership ID',
    'Member Name',
    'Attendees Aged 5+',
    'Children Under 5',
    'Total Headcount',
    'Expected Payment (GBP)',
    'Payment Reference',
    'Amount Received (GBP)',
    'Outstanding Amount (GBP)',
    'Payment Verified',
    'Registration Status',
    'Confirmed Headcount'
  ];

  const rows = this.registrations.map(r => [

    r.memberId,
    r.fullName,
    r.paidAttendees,
    r.childrenUnder5,
    this.getHeadcount(r),
    this.getExpectedAmount(r).toFixed(2),
    r.paymentReference,
    r.amountReceived.toFixed(2),

    Math.max(
      0,
      this.getExpectedAmount(r) - r.amountReceived
    ).toFixed(2),

    r.paymentVerified ? 'Yes' : 'No',

    this.isConfirmed(r) ? 'Confirmed' : 'Pending',

    this.isConfirmed(r) ? this.getHeadcount(r) : 0

  ]);

  const csvContent = [headers, ...rows]
    .map(row =>
      row.map(value => this.escapeCsv(value)).join(',')
    )
    .join('\r\n');

  const blob = new Blob(
    ['\uFEFF', csvContent],
    { type: 'text/csv;charset=utf-8;' }
  );

  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');

  const date = new Date().toISOString().slice(0, 10);

  link.href = url;

  link.download =
    `MAS-Christmas-NewYear-2027-${date}.csv`;

  document.body.appendChild(link);

  link.click();

  document.body.removeChild(link);

  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

}