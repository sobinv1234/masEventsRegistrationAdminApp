import { ChangeDetectorRef, Component, inject, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import {RouterLink} from '@angular/router';
import {AdminSession} from '../admin-dashboard/admin-session';

interface FamilyRegistration {
  id: string;
  memberId: string;
  fullName: string;
  mobileNumber: string;
  email: string;
  paidAttendees: number;
  childrenUnder5: number;
  paymentReference: string;
  amountReceived: number;
  paymentVerified: boolean;
  verifiedAt: string | null;
}

interface ChristmasRegistrationResponse {
  id: string;
  membershipId: string;
  fullName: string;
  mobileNumber: string;
  email: string;
  paidAttendees: number;
  childrenUnder5: number;
  paymentReference: string;
  amountDuePence: number;
  amountReceivedPence: number;
  paymentVerified: boolean;
  verifiedAt: string | null;
}

type PageSize = 10 | 25 | 50;

function isChristmasRegistrationResponse(
  value: unknown,
): value is ChristmasRegistrationResponse {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const row = value as Record<string, unknown>;
  return (
    typeof row['id'] === 'string' &&
    typeof row['membershipId'] === 'string' &&
    typeof row['fullName'] === 'string' &&
    typeof row['mobileNumber'] === 'string' &&
    typeof row['email'] === 'string' &&
    typeof row['paidAttendees'] === 'number' &&
    typeof row['childrenUnder5'] === 'number' &&
    typeof row['paymentReference'] === 'string' &&
    typeof row['amountDuePence'] === 'number' &&
    typeof row['amountReceivedPence'] === 'number' &&
    typeof row['paymentVerified'] === 'boolean' &&
    (typeof row['verifiedAt'] === 'string' || row['verifiedAt'] === null)
  );
}

@Component({
  selector: 'app-xmasnewyear-dashboard',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './xmasnewyear-dashboard.html',
  styleUrls: ['./xmasnewyear-dashboard.scss']
})
export class XmasNewyearDashboard
implements OnInit{
    private readonly changeDetector = inject(ChangeDetectorRef);
    private readonly adminSession = inject(AdminSession)
    get loggedIn(): boolean {
        return this.adminSession.isAuthenticated;
    }
    signOut(): void {
        this.adminSession.signOut();
    }

  readonly ticketPrice = 20;

  searchText = '';
  statusFilter = 'all';
  pageSize: PageSize = 10;
  currentPage = 1;

 registrations: FamilyRegistration[] = [];

isLoading = false;
errorMessage = '';
isDeletingAll = false;
showDeleteAllConfirmation = false;
ngOnInit(): void {
  if(this.loggedIn) {
    void this.loadRegistrations();
  }
}
async loadRegistrations(): Promise<void> {
  this.isLoading = true;
  this.errorMessage = '';

  try {
    const response = await fetch(
      '/api/admin/christmas-registration',
      {
        method: 'GET',
        headers: {
          Authorization: this.adminSession.authorization
        }
      }
    );

    if (!response.ok) {
      throw new Error('Unable to load registrations.');
    }

    const rows: unknown = await response.json();
    if (!Array.isArray(rows) || !rows.every(isChristmasRegistrationResponse)) {
      throw new Error('The registration service returned invalid records.');
    }

    this.registrations = rows.map((row) => ({
      id: row.id,
      memberId: row.membershipId,
      fullName: row.fullName,
      mobileNumber: row.mobileNumber,
      email: row.email,
      paidAttendees: row.paidAttendees,
      childrenUnder5: row.childrenUnder5,
      paymentReference: row.paymentReference,
      amountReceived: row.amountReceivedPence / 100,
      paymentVerified: row.paymentVerified,
      verifiedAt: row.verifiedAt,
    }));
    this.currentPage = Math.min(this.currentPage, this.totalPages);

  } catch (error) {
    this.errorMessage = error instanceof Error
      ? error.message
      : 'Unable to load Christmas registrations.';
  } finally {
    this.isLoading = false;
    this.changeDetector.markForCheck();
  }
}
requestDeleteAll(): void {
  if (this.registrations.length === 0 || this.isLoading || this.isDeletingAll) {
    return;
  }
  this.showDeleteAllConfirmation = true;
}

cancelDeleteAll(): void {
  this.showDeleteAllConfirmation = false;
}

async deleteAllRegistrations(): Promise<void> {
  if (!this.showDeleteAllConfirmation || this.isDeletingAll) {
    return;
  }

  this.errorMessage = '';
  this.isDeletingAll = true;
  try {
    const response = await fetch('/api/admin/christmas-registration', {
      method: 'DELETE',
      headers: {
        Authorization: this.adminSession.authorization,
      },
    });

    if (!response.ok) {
      const result: { message?: unknown } = await response.json();
      throw new Error(
        typeof result.message === 'string'
          ? result.message
          : 'Unable to delete Christmas registrations.',
      );
    }

    this.registrations = [];
    this.currentPage = 1;
    this.showDeleteAllConfirmation = false;
  } catch (error) {
    this.errorMessage = error instanceof TypeError
      ? 'Could not reach the dashboard service. Please try again.'
      : error instanceof Error
        ? error.message
        : 'Unable to delete Christmas registrations.';
  } finally {
    this.isDeletingAll = false;
    this.changeDetector.markForCheck();
  }
}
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
async verifyPayment(
  r: FamilyRegistration,
  verified: boolean
): Promise<void> {

  if (this.isLoading) {
    return;
  }

  this.errorMessage = '';
  this.isLoading = true;

  try {
    const response = await fetch(
      '/api/admin/christmas-registration',
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: this.adminSession.authorization
        },
        body: JSON.stringify({
          id: r.id,
          amountReceivedPence:
            Math.round(r.amountReceived * 100),
          paymentVerified:
            verified && r.amountReceived > 0
        })
      }
    );

    const result = await response.json();

    if (!response.ok) {
      throw new Error(
        result.message || 'Payment update failed.'
      );
    }

    r.paymentVerified = result.paymentVerified;
    r.amountReceived =
      result.amountReceivedPence / 100;
    r.verifiedAt = result.verifiedAt;

  } catch (error) {
    this.errorMessage =
      'Unable to save payment details. Please retry.';
  } finally {
    this.isLoading = false;
    this.changeDetector.markForCheck();
  }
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
    const membershipSearch = /^[0-9]+$/.test(search)
      ? search.replace(/^0+(?=\d)/, '')
      : search;

    return this.registrations.filter(r => {
      const membershipId = r.memberId.trim().toLowerCase();
      const normalizedMembershipId = membershipId.replace(/^0+(?=\d)/, '');

      const matchesSearch =
        membershipId.includes(search) ||
        normalizedMembershipId.includes(membershipSearch) ||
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

  get totalPages(): number {
    return Math.max(1, Math.ceil(this.filteredRegistrations.length / this.pageSize));
  }

  get paginatedRegistrations(): FamilyRegistration[] {
    const start = (this.currentPage - 1) * this.pageSize;
    return this.filteredRegistrations.slice(start, start + this.pageSize);
  }

  get firstVisibleRegistration(): number {
    return this.filteredRegistrations.length === 0
      ? 0
      : (this.currentPage - 1) * this.pageSize + 1;
  }

  get lastVisibleRegistration(): number {
    return Math.min(
      this.currentPage * this.pageSize,
      this.filteredRegistrations.length,
    );
  }

  onPaginationFilterChanged(): void {
    this.currentPage = 1;
  }

  goToPage(page: number): void {
    this.currentPage = Math.min(Math.max(1, page), this.totalPages);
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