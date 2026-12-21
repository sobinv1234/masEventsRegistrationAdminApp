import { ChangeDetectorRef, Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule, NgForm } from '@angular/forms';

type MembershipMatch = {
  membershipNumber: string;
  names: string[];
  membershipHolderName?: string;
  email?: string;
};

@Component({
  selector: 'app-xmasnewyear-registration',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './xmasnewyear-registration.html',
  styleUrls: ['./xmasnewyear-registration.scss']
})
export class XmasNewyearRegistration {
  private readonly changeDetector = inject(ChangeDetectorRef);
  private memberLookupRequest = 0;
  private phoneLookupRequest = 0;
  private autoFilledName = '';
  private autoFilledEmail = '';

  memberId = '';
  fullName = '';
  mobileNumber = '';
  email = '';
  paidAttendees = 1;
  childrenUnder5 = 0;
  readonly ticketPrice = 20;
  paymentReference = '';
  paymentConfirmed = false;
  isSubmitting = false;
  submissionSuccess = false;
  registrationSaved = false;
  successMessage = '';
  errorMessage = '';
  isLookingUpMember = false;
  isLookingUpPhone = false;
  membershipLookupMessage = '';
  phoneLookupMessage = '';
  phoneMatches: MembershipMatch[] = [];
  selectedPhoneMembership = '';

  get totalHeadcount(): number {
    return this.paidAttendees + this.childrenUnder5;
  }

  get totalAmount(): number {
    return this.paidAttendees * this.ticketPrice;
  }

  get showPhoneMembershipOptions(): boolean {
    if (this.phoneMatches.length > 1) {
      return true;
    }

    return this.phoneMatches.length === 1 &&
      Boolean(this.memberId.trim()) &&
      this.normalizeMembershipNumber(this.memberId) !==
        this.normalizeMembershipNumber(this.phoneMatches[0].membershipNumber);
  }

  onMemberIdChanged(): void {
    this.memberLookupRequest += 1;
    this.phoneLookupRequest += 1;
    this.isLookingUpMember = false;
    this.isLookingUpPhone = false;
    this.phoneMatches = [];
    this.selectedPhoneMembership = '';
    this.membershipLookupMessage = '';
    this.phoneLookupMessage = '';
    this.clearAutoFilledDetails();
  }

  onMobileChanged(): void {
    this.phoneLookupRequest += 1;
    this.isLookingUpPhone = false;
    this.phoneMatches = [];
    this.selectedPhoneMembership = '';
    this.phoneLookupMessage = '';
  }

  async lookupMemberById(): Promise<void> {
    const membershipNumber = this.memberId.trim();
    if (!membershipNumber || this.isLookingUpMember) {
      return;
    }

    const requestId = ++this.memberLookupRequest;
    this.isLookingUpMember = true;
    this.membershipLookupMessage = '';

    try {
      const response = await fetch('/api/membership-lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ membershipNumber }),
        cache: 'no-store',
      });
      const result = await this.readApiResponse(response, 'Membership lookup');

      if (
        requestId !== this.memberLookupRequest ||
        membershipNumber !== this.memberId.trim()
      ) {
        return;
      }

      if (!response.ok) {
        this.membershipLookupMessage =
          typeof result['message'] === 'string'
            ? result['message']
            : result['renewed'] === true
              ? 'Membership is current, but no contact details were found. Enter your details below.'
              : 'No member found for that membership number. Enter your details below.';
        return;
      }

      if (
        !Array.isArray(result['names']) ||
        !result['names'].every((name) => typeof name === 'string') ||
        (result['memberName'] !== undefined && typeof result['memberName'] !== 'string') ||
        (result['email'] !== undefined && typeof result['email'] !== 'string')
      ) {
        throw new Error('The membership lookup returned invalid details.');
      }

      const name =
        typeof result['memberName'] === 'string' && result['memberName'].trim()
          ? result['memberName'].trim()
          : result['names'][0]?.trim() ?? '';
      const email = typeof result['email'] === 'string' ? result['email'].trim() : '';
      this.setMemberDetails(name, email);
      this.membershipLookupMessage = name || email
        ? 'Member details found. Please check them before continuing.'
        : 'Membership found. Enter your name and email below.';
    } catch (error) {
      if (requestId === this.memberLookupRequest) {
        this.membershipLookupMessage =
          error instanceof TypeError
            ? 'Could not reach the member lookup service. Please try again.'
            : error instanceof Error
              ? error.message
              : 'Could not look up this membership number.';
      }
    } finally {
      if (requestId === this.memberLookupRequest) {
        this.isLookingUpMember = false;
        this.changeDetector.markForCheck();
      }
    }
  }

  async lookupMembershipByPhone(): Promise<void> {
    const phone = this.mobileNumber.trim();
    if (!phone || this.isLookingUpPhone) {
      return;
    }
    if (phone.replace(/\D/g, '').length < 7) {
      this.phoneLookupMessage = 'Enter a valid mobile number to search.';
      return;
    }

    const requestId = ++this.phoneLookupRequest;
    this.isLookingUpPhone = true;
    this.phoneLookupMessage = '';
    this.phoneMatches = [];
    this.selectedPhoneMembership = '';

    try {
      const response = await fetch('/api/membership-phone-lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone }),
        cache: 'no-store',
      });
      const result = await this.readApiResponse(response, 'Mobile lookup');

      if (requestId !== this.phoneLookupRequest || phone !== this.mobileNumber.trim()) {
        return;
      }

      if (!response.ok) {
        this.phoneLookupMessage =
          typeof result['message'] === 'string'
            ? result['message']
            : 'No membership was found for this mobile number.';
        return;
      }

      if (
        !Array.isArray(result['matches']) ||
        !result['matches'].every(
          (match): match is MembershipMatch =>
            typeof match === 'object' &&
            match !== null &&
            typeof match.membershipNumber === 'string' &&
            Array.isArray(match.names) &&
            match.names.every((name: unknown) => typeof name === 'string') &&
            (match.membershipHolderName === undefined ||
              typeof match.membershipHolderName === 'string') &&
            (match.email === undefined || typeof match.email === 'string'),
        )
      ) {
        throw new Error('The mobile lookup returned invalid details.');
      }

      this.phoneMatches = result['matches'];
      if (this.phoneMatches.length === 1) {
        const match = this.phoneMatches[0];
        const currentMembershipNumber =
          this.normalizeMembershipNumber(this.memberId);
        if (
          !currentMembershipNumber ||
          currentMembershipNumber ===
            this.normalizeMembershipNumber(match.membershipNumber)
        ) {
          this.selectPhoneMembership(match.membershipNumber);
        } else {
          this.phoneLookupMessage =
            'This mobile number matches a different membership. Select it below if you want to use that membership.';
        }
      } else if (this.phoneMatches.length > 1) {
        const currentMatch = this.phoneMatches.find(
          (match) =>
            this.normalizeMembershipNumber(match.membershipNumber) ===
            this.normalizeMembershipNumber(this.memberId),
        );
        if (currentMatch) {
          this.selectPhoneMembership(currentMatch.membershipNumber);
        } else {
          this.phoneLookupMessage =
            'More than one membership uses this mobile number. Select the correct membership number.';
        }
      } else {
        this.phoneLookupMessage =
          'No membership was found for this mobile number. Enter your membership number instead.';
      }
    } catch (error) {
      if (requestId === this.phoneLookupRequest) {
        this.phoneLookupMessage =
          error instanceof TypeError
            ? 'Could not reach the mobile lookup service. Please try again.'
            : error instanceof Error
              ? error.message
              : 'Could not look up this mobile number.';
      }
    } finally {
      if (requestId === this.phoneLookupRequest) {
        this.isLookingUpPhone = false;
        this.changeDetector.markForCheck();
      }
    }
  }

  selectPhoneMembership(membershipNumber: string): void {
    const match = this.phoneMatches.find(
      (candidate) => candidate.membershipNumber === membershipNumber,
    );
    if (!match) {
      return;
    }

    this.memberLookupRequest += 1;
    this.isLookingUpMember = false;
    this.clearAutoFilledDetails();
    this.memberId = match.membershipNumber;
    const name = match.membershipHolderName?.trim() || match.names[0]?.trim() || '';
    const email = match.email?.trim() || '';
    this.setMemberDetails(name, email);
    this.selectedPhoneMembership = match.membershipNumber;
    this.phoneLookupMessage = 'Membership number and available contact details found.';
    this.membershipLookupMessage = '';
    this.changeDetector.markForCheck();
  }

  async submitRegistration(registrationForm: NgForm): Promise<void> {
    if (this.isSubmitting || this.submissionSuccess) {
      return;
    }

    this.errorMessage = '';
    this.successMessage = '';
    this.registrationSaved = false;

    if (registrationForm.invalid) {
      registrationForm.control.markAllAsTouched();
      this.errorMessage = 'Please complete all required fields before submitting.';
      return;
    }

    if (!/^[0-9]+$/.test(this.memberId.trim())) {
      this.errorMessage = 'Please enter a valid MAS membership ID.';
      return;
    }

    if (!Number.isSafeInteger(this.paidAttendees) ||
        this.paidAttendees < 1 ||
        !Number.isSafeInteger(this.childrenUnder5) ||
        this.childrenUnder5 < 0) {
      this.errorMessage = 'Please enter valid attendee numbers.';
      return;
    }

    if (!this.paymentConfirmed || !this.paymentReference.trim()) {
      this.errorMessage =
        'Please confirm your payment and enter the bank transfer reference.';
      return;
    }

    this.isSubmitting = true;
    try {
      const response = await fetch('/api/christmas-registration', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          memberId: this.memberId.trim(),
          fullName: this.fullName.trim(),
          mobileNumber: this.mobileNumber.trim(),
          email: this.email.trim(),
          paidAttendees: this.paidAttendees,
          childrenUnder5: this.childrenUnder5,
          paymentReference: this.paymentReference.trim(),
          paymentConfirmed: this.paymentConfirmed,
        }),
      });
      const result = await this.readApiResponse(response, 'Registration');

      if (!response.ok) {
        this.registrationSaved = result['registrationSaved'] === true;
        this.errorMessage =
          typeof result['message'] === 'string'
            ? result['message']
            : 'Registration failed. Please try again.';
        return;
      }

      this.submissionSuccess = true;
      this.registrationSaved = true;
      this.successMessage =
        typeof result['message'] === 'string'
          ? result['message']
          : 'Registration submitted successfully.';
    } catch (error) {
      this.errorMessage =
        error instanceof TypeError
          ? 'Unable to reach the registration service. Please try again.'
          : error instanceof Error
            ? error.message
            : 'Unable to submit registration. Please try again.';
    } finally {
      this.isSubmitting = false;
      this.changeDetector.markForCheck();
    }
  }

  private setMemberDetails(name: string, email: string): void {
    this.fullName = name;
    this.email = email;
    this.autoFilledName = name;
    this.autoFilledEmail = email;
  }

  private clearAutoFilledDetails(): void {
    if (this.autoFilledName && this.fullName === this.autoFilledName) {
      this.fullName = '';
    }
    if (this.autoFilledEmail && this.email === this.autoFilledEmail) {
      this.email = '';
    }
    this.autoFilledName = '';
    this.autoFilledEmail = '';
  }

  private normalizeMembershipNumber(value: string): string {
    return value.trim().replace(/^0+(?=\d)/, '');
  }

  private async readApiResponse(
    response: Response,
    operation: string,
  ): Promise<Record<string, unknown>> {
    const contentType = response.headers.get('content-type')?.toLowerCase() ?? '';
    if (!contentType.includes('application/json')) {
      throw new Error(
        `${operation} service returned an unexpected response (HTTP ${response.status}). Please try again later.`,
      );
    }

    let result: unknown;
    try {
      result = await response.json();
    } catch {
      throw new Error(
        `${operation} service returned invalid data (HTTP ${response.status}). Please try again later.`,
      );
    }

    if (typeof result !== 'object' || result === null || Array.isArray(result)) {
      throw new Error(
        `${operation} service returned invalid data (HTTP ${response.status}). Please try again later.`,
      );
    }
    return result as Record<string, unknown>;
  }
}
