import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';

@Component({
  selector: 'app-xmasnewyear-registration',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './xmasnewyear-registration.html',
  styleUrls: ['./xmasnewyear-registration.scss']
})
export class XmasNewyearRegistration {

  memberId: string = '';
  fullName: string = '';
  mobileNumber: string = '';
  email: string = '';

  paidAttendees: number = 1;
  childrenUnder5: number = 0;

  readonly ticketPrice: number = 20;

  paymentReference: string = '';
  paymentConfirmed: boolean = false;
  isSubmitting: boolean = false;
  submissionSuccess: boolean = false;
  successMessage: string = '';
  errorMessage: string = '';

  get totalHeadcount(): number {
    return this.paidAttendees + this.childrenUnder5;
  }

  get totalAmount(): number {
    return this.paidAttendees * this.ticketPrice;
  }
async submitRegistration(): Promise<void> {
  if (this.isSubmitting || this.submissionSuccess) {
    return;
  }

  this.errorMessage = '';
  this.successMessage = '';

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

  if (!this.paymentConfirmed ||
      !this.paymentReference.trim()) {
    this.errorMessage = 'Please confirm your payment and enter the bank transfer reference.';
    return;
  }

  this.isSubmitting = true;

try {
  const response = await fetch('/api/christmas-registration', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      membershipId: this.memberId.trim(),
      fullName: this.fullName.trim(),
      mobileNumber: this.mobileNumber.trim(),
      email: this.email.trim(),
      paidAttendees: this.paidAttendees,
      childrenUnder5: this.childrenUnder5,
      paymentReference: this.paymentReference.trim(),
      paymentConfirmed: this.paymentConfirmed
    })
  });

  const result = await response.json();

  if (!response.ok) {
    this.errorMessage =
      result.message || 'Registration failed.';
    return;
  }

  this.submissionSuccess = true;
  this.successMessage =
    'Registration submitted successfully. Your booking is pending payment verification by MAS.';

} catch (error) {
  this.errorMessage =
    'Unable to submit registration. Please try again.';
} finally {
  this.isSubmitting = false;
}
}
}
