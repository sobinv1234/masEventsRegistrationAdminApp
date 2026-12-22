import { ChangeDetectorRef, Component, inject } from '@angular/core';
import { FormsModule, NgForm } from '@angular/forms';
import { RouterLink } from '@angular/router';
import type {
  MembershipApplicationChild,
  MembershipApplicationDetails,
} from '../../membership-application';

@Component({
  selector: 'app-new-membership',
  imports: [FormsModule, RouterLink],
  templateUrl: './new-membership.html',
  styleUrl: './new-membership.scss',
})
export class NewMembership {
  private readonly changeDetector = inject(ChangeDetectorRef);
  protected readonly children: MembershipApplicationChild[] = Array.from(
    { length: 4 },
    () => ({ name: '', age: null }),
  );
  protected email = '';
  protected membershipType: MembershipApplicationDetails['membershipType'] = 'individual';
  protected paymentStatus: MembershipApplicationDetails['paymentStatus'] = 'paid';
  protected paymentDate = '';
  protected membershipHolderName = '';
  protected memberAge: number | null = null;
  protected spouseName = '';
  protected spouseAge: number | null = null;
  protected otherFamilyMembers = '';
  protected address = '';
  protected postcode = '';
  protected keralaHomeAddress = '';
  protected phone = '';
  protected spousePhone = '';
  protected additionalPhones = '';
  protected consent = false;
  protected submitting = false;
  protected submitted = false;
  protected errorMessage = '';
  protected successMessage = '';

  protected async submitApplication(form: NgForm): Promise<void> {
    if (this.submitting || this.submitted) {
      return;
    }
    this.errorMessage = '';
    this.successMessage = '';

    if (form.invalid) {
      form.control.markAllAsTouched();
      this.errorMessage = 'Please complete all required fields before submitting.';
      return;
    }

    this.submitting = true;
    const application: MembershipApplicationDetails = {
      email: this.email.trim(),
      membershipType: this.membershipType,
      paymentStatus: this.paymentStatus,
      paymentDate: this.paymentStatus === 'paid' ? this.paymentDate : null,
      membershipHolderName: this.membershipHolderName.trim(),
      memberAge: this.memberAge ?? 0,
      spouseName: this.spouseName.trim(),
      spouseAge: this.spouseAge,
      children: this.children.map((child) => ({
        name: child.name.trim(),
        age: child.age,
      })),
      otherFamilyMembers: this.otherFamilyMembers.trim(),
      address: this.address.trim(),
      postcode: this.postcode.trim(),
      keralaHomeAddress: this.keralaHomeAddress.trim(),
      phone: this.phone.trim(),
      spousePhone: this.spousePhone.trim(),
      additionalPhones: this.additionalPhones.trim(),
      consent: true,
    };

    try {
      const response = await fetch('/api/membership-applications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(application),
      });
      const result = await this.readApiResponse(response);
      if (!response.ok) {
        throw new Error(
          typeof result['message'] === 'string'
            ? result['message']
            : 'Could not submit your membership application.',
        );
      }

      this.successMessage =
        typeof result['message'] === 'string'
          ? result['message']
          : 'Thank you. Your membership application has been submitted.';
      this.submitted = true;
    } catch (error) {
      this.errorMessage =
        error instanceof TypeError
          ? 'Could not reach the membership application service. Please try again.'
          : error instanceof Error
            ? error.message
            : 'Could not submit your membership application.';
    } finally {
      this.submitting = false;
      this.changeDetector.markForCheck();
    }
  }

  private async readApiResponse(
    response: Response,
  ): Promise<Record<string, unknown>> {
    if (!response.headers.get('content-type')?.toLowerCase().includes('application/json')) {
      throw new Error(
        `The membership service returned an unexpected response (HTTP ${response.status}). Please try again later.`,
      );
    }
    const result: unknown = await response.json();
    if (typeof result !== 'object' || result === null || Array.isArray(result)) {
      throw new Error('The membership service returned invalid data.');
    }
    return result as Record<string, unknown>;
  }
}
