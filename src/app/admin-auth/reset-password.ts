import { ChangeDetectorRef, Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';

@Component({
  selector: 'app-reset-password',
  imports: [FormsModule, RouterLink],
  templateUrl: './reset-password.html',
  styleUrl: './reset-password.scss',
})
export class ResetPassword {
  private readonly route = inject(ActivatedRoute);
  private readonly changeDetector = inject(ChangeDetectorRef);
  protected readonly token = this.route.snapshot.queryParamMap.get('token') ?? '';
  protected password = '';
  protected confirmPassword = '';
  protected loading = false;
  protected errorMessage = '';
  protected successMessage = '';

  protected async submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    this.errorMessage = '';
    this.successMessage = '';
    if (!/^[\da-f]{64}$/i.test(this.token)) {
      this.errorMessage = 'This reset link is invalid or incomplete.';
      return;
    }
    if (this.password.length < 12 || this.password.length > 128) {
      this.errorMessage = 'Use a password between 12 and 128 characters.';
      return;
    }
    if (this.password !== this.confirmPassword) {
      this.errorMessage = 'The passwords do not match.';
      return;
    }

    this.loading = true;
    try {
      const response = await fetch('/api/admin/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: this.token, password: this.password }),
        cache: 'no-store',
      });
      let result: unknown;
      try {
        result = await response.json();
      } catch {
        throw new Error(`The reset service returned an invalid response (HTTP ${response.status}).`);
      }
      if (!isRecord(result)) {
        throw new Error(`The reset service returned an invalid response (HTTP ${response.status}).`);
      }
      const message = result['message'];
      if (!response.ok) {
        throw new Error(
          typeof message === 'string'
            ? message
            : `Could not reset the password (HTTP ${response.status}).`,
        );
      }
      if (typeof message !== 'string') {
        throw new Error('The reset service returned an invalid response.');
      }
      this.successMessage = message;
      this.password = '';
      this.confirmPassword = '';
    } catch (error) {
      this.errorMessage =
        error instanceof TypeError
          ? 'Could not reach the password reset service. Please try again.'
          : error instanceof Error
            ? error.message
            : 'Could not reset the password.';
    } finally {
      this.loading = false;
      this.changeDetector.markForCheck();
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
