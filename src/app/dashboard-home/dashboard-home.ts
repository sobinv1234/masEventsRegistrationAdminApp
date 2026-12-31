import { ChangeDetectorRef, Component, inject, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AdminSession } from '../admin-dashboard/admin-session';
import type { NewMembershipApplication } from '../../membership-application';
import type { MembershipProfile } from '../../membership-profile';

type Member = {
  membershipNumber: string;
  applicationId?: string;
  names: string[];
  phones: string[];
  email: string;
  address?: string;
  addressUpdatedAt?: string;
  newMembershipApplication?: NewMembershipApplication;
  contactDetails?: {
    name: string;
    phone: string;
    email: string;
    address: string;
    keralaHomeAddress: string;
    membershipType?: 'individual' | 'family';
    spouseName: string;
    spouseAge: number | null;
    spousePhone: string;
    children: { name: string; age: number | null }[];
    consent: boolean;
    updatedAt: string;
  } | null;
  renewalDetails?: {
    membershipType: 'individual' | 'family';
    membershipHolderName?: string;
    mobileNumber?: string;
    email?: string;
    address?: string;
    memberAge: number | null;
    spouseName: string;
    spouseAge: number | null;
    children: { name: string; age: number | null }[];
    otherFamilyMembers: string;
    postcode: string;
    spousePhone: string;
    additionalPhones: string;
    phone?: string;
    consent?: boolean;
  } | null;
};

type Registration = { membershipNumber?: string };

type ContactDetailsUpdate = {
  createdAt?: string;
  membershipNumber: string;
  name?: string;
  phone?: string;
  membershipType?: 'individual' | 'family';
  email: string;
  address: string;
  keralaHomeAddress?: string;
  spouseName?: string;
  spouseAge?: number | null;
  spousePhone?: string;
  children?: { name: string; age: number | null }[];
  consent?: boolean;
};

type Event = {
  name: string;
  date: string;
};

const upcomingEvents: Event[] = [
  { name: 'Board Games Day', date: 'Saturday, 28 November 2026' },
  { name: 'Christmas & New Year Celebration', date: 'Saturday, 9 January 2027' },
  { name: 'Badminton Tournament', date: 'Saturday, 16 January 2027' },
  { name: 'Volleyball Tournament', date: 'Saturday, 20 February 2027' },
  { name: 'Football Tournament', date: 'To be confirmed' },
  { name: 'Family Outing', date: 'To be confirmed' },
  { name: 'Nurses Day & Women’s Day', date: 'To be confirmed' },
  { name: 'Sports Day', date: 'To be confirmed' },
  { name: 'Family Day', date: 'To be confirmed' },
  { name: 'Cricket Tournament', date: 'To be confirmed' },
  { name: 'Grand Onam Celebration', date: 'To be confirmed' },
  { name: 'Executive Committee Handover', date: 'To be confirmed' },
];

@Component({
  selector: 'app-dashboard-home',
  imports: [FormsModule, RouterLink],
  templateUrl: './dashboard-home.html',
  styleUrl: './dashboard-home.scss',
})
export class DashboardHome implements OnInit {
  private readonly changeDetector = inject(ChangeDetectorRef);
  private readonly adminSession = inject(AdminSession);

  protected username = '';
  protected password = '';
  protected authMode: 'login' | 'register' | 'forgot' = 'login';
  protected registrationName = '';
  protected registrationEmail = '';
  protected registrationPhone = '';
  protected registrationPassword = '';
  protected forgotEmail = '';
  protected authNotice = '';
  protected searchTerm = '';
  protected members: Member[] = [];
  protected renewals: MembershipProfile[] = [];
  protected registrations: Registration[] = [];
  protected addressErrorMessage = '';
  protected renewalErrorMessage = '';
  protected renewalsLoading = false;
  protected loggedIn = this.adminSession.isAuthenticated;
  protected loading = false;
  protected errorMessage = '';
  protected readonly events = upcomingEvents;

  private get authorization(): string {
    return this.adminSession.authorization;
  }

  private set authorization(value: string) {
    this.adminSession.authorization = value;
  }

  ngOnInit(): void {
    if (this.loggedIn) {
      void this.refresh();
    }
  }

  protected get filteredMembers(): Member[] {
    const query = this.searchTerm.trim().toLocaleLowerCase();
    if (!query) {
      return this.members;
    }

    return this.members.filter((member) =>
      [
        member.membershipNumber,
        ...member.names,
        ...member.phones,
        member.email,
        member.address ?? '',
        this.formatRenewalDetails(member),
        this.formatMembershipApplication(member),
      ].some((value) => value.toLocaleLowerCase().includes(query)),
    );
  }

  protected get directoryMemberCount(): number {
    return this.members.filter((member) => !member.applicationId).length;
  }

  protected formatRenewalDetails(member: Member): string {
    const details = member.renewalDetails;
    const contactDetails = member.contactDetails;
    return [
      details ? `${details.membershipType} membership` : '',
      details?.memberAge !== null && details?.memberAge !== undefined
        ? `Member age: ${details.memberAge}`
        : '',
      details?.spouseName
        ? `Spouse: ${details.spouseName}${details.spouseAge !== null ? ` (${details.spouseAge})` : ''}`
        : '',
      ...(details?.children ?? [])
        .filter((child) => child.name)
        .map((child) => `Child: ${child.name}${child.age !== null ? ` (${child.age})` : ''}`),
      details?.otherFamilyMembers ?? '',
      details?.postcode ? `Postcode: ${details.postcode}` : '',
      details?.spousePhone ? `Spouse phone: ${details.spousePhone}` : '',
      details?.additionalPhones ?? '',
      contactDetails?.name ? `Contact update: ${contactDetails.name}` : '',
      contactDetails?.membershipType
        ? `Contact update membership type: ${contactDetails.membershipType}`
        : '',
      contactDetails?.phone ? `Contact update phone: ${contactDetails.phone}` : '',
      contactDetails?.email ? `Contact update email: ${contactDetails.email}` : '',
      contactDetails?.address ? `Contact update address: ${contactDetails.address}` : '',
      contactDetails?.keralaHomeAddress
        ? `Kerala home address: ${contactDetails.keralaHomeAddress}`
        : '',
      contactDetails?.spouseName
        ? `Contact update spouse: ${contactDetails.spouseName}${contactDetails.spouseAge !== null ? ` (${contactDetails.spouseAge})` : ''}`
        : '',
      ...((contactDetails?.children ?? [])
        .filter((child) => child.name)
        .map((child) => `Contact update child: ${child.name}${child.age !== null ? ` (${child.age})` : ''}`)),
    ]
      .filter(Boolean)
      .join('; ');
  }

  protected get registeredMembershipCount(): number {
    const registeredNumbers = new Set(
      this.registrations
        .map((registration) => registration.membershipNumber?.trim())
        .filter((number): number is string => Boolean(number)),
    );
    return registeredNumbers.size;
  }

  protected get registrationProgress(): number {
    return this.directoryMemberCount
      ? Math.min(100, Math.round((this.registrations.length / this.directoryMemberCount) * 100))
      : 0;
  }

  protected formatApplicationDate(value: string): string {
    return new Date(value).toLocaleString();
  }

  private formatMembershipApplication(member: Member): string {
    const application = member.newMembershipApplication;
    if (!application) {
      return '';
    }
    return [
      application.membershipNumber ?? '',
      application.createdAt,
      application.email,
      application.membershipType,
      application.paymentStatus,
      application.paymentDate ?? '',
      application.membershipHolderName,
      application.memberAge.toString(),
      application.spouseName,
      application.spouseAge?.toString() ?? '',
      ...application.children.flatMap((child) => [
        child.name,
        child.age?.toString() ?? '',
      ]),
      application.otherFamilyMembers,
      application.address,
      application.postcode,
      application.keralaHomeAddress,
      application.phone,
      application.spousePhone,
      application.additionalPhones,
    ].join(' ');
  }

  protected async login(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    this.errorMessage = '';
    this.authNotice = '';
    this.loading = true;
    try {
      await this.adminSession.signIn(this.username, this.password);
      this.loggedIn = true;
      await this.loadDashboard();
      if (this.errorMessage) {
        throw new Error(this.errorMessage);
      }
      this.password = '';
    } catch (error) {
      this.authorization = '';
      this.loggedIn = false;
      this.errorMessage =
        error instanceof Error ? error.message : 'Could not sign in.';
    } finally {
      this.loading = false;
      this.changeDetector.markForCheck();
    }
  }

  protected setAuthMode(mode: 'login' | 'register' | 'forgot'): void {
    this.authMode = mode;
    this.errorMessage = '';
    this.authNotice = '';
  }

  protected async registerAdmin(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    this.errorMessage = '';
    this.authNotice = '';
    this.loading = true;
    try {
      const response = await fetch('/api/admin/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: this.registrationName,
          email: this.registrationEmail,
          phone: this.registrationPhone,
          password: this.registrationPassword,
        }),
      });
      const result = await this.readAuthResponse(response);
      this.authNotice = result;
      this.authMode = 'login';
      this.registrationPassword = '';
    } catch (error) {
      this.errorMessage =
        error instanceof TypeError
          ? 'Could not reach the admin registration service. Please try again.'
          : error instanceof Error
            ? error.message
            : 'Could not submit the admin registration.';
    } finally {
      this.loading = false;
      this.changeDetector.markForCheck();
    }
  }

  protected async requestPasswordReset(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    this.errorMessage = '';
    this.authNotice = '';
    this.loading = true;
    try {
      const response = await fetch('/api/admin/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: this.forgotEmail }),
      });
      this.authNotice = await this.readAuthResponse(response);
    } catch (error) {
      this.errorMessage =
        error instanceof TypeError
          ? 'Could not reach the password recovery service. Please try again.'
          : error instanceof Error
            ? error.message
            : 'Could not request a password reset.';
    } finally {
      this.loading = false;
      this.changeDetector.markForCheck();
    }
  }

  protected async refresh(): Promise<void> {
    await this.loadDashboard();
  }

  protected downloadExcel(): void {
    if (!this.members.length) {
      return;
    }

    try {
      const blob = new Blob([`\uFEFF${this.buildCsv()}`], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `MAS-members-${new Date().toISOString().slice(0, 10)}.csv`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      this.errorMessage =
        error instanceof Error
          ? `Could not create the member download: ${error.message}`
          : 'Could not create the member download.';
      this.changeDetector.markForCheck();
    }
  }

  protected signOut(): void {
    this.adminSession.signOut();
    this.username = '';
    this.password = '';
    this.searchTerm = '';
    this.members = [];
    this.renewals = [];
    this.registrations = [];
    this.addressErrorMessage = '';
    this.renewalErrorMessage = '';
    this.loggedIn = false;
    this.errorMessage = '';
  }

  private async loadDashboard(): Promise<void> {
    this.errorMessage = '';
    this.loading = true;
    try {
      const headers = { Authorization: this.authorization };
      const [registrationsResponse, membersResponse] = await Promise.all([
        fetch('/api/admin/registrations', { headers, cache: 'no-store' }),
        fetch('/api/admin/members', { headers, cache: 'no-store' }),
      ]);
      if (!registrationsResponse.ok) {
        throw new Error(await this.getApiError(registrationsResponse, 'Could not load registrations.'));
      }
      if (!membersResponse.ok) {
        throw new Error(await this.getApiError(membersResponse, 'Could not load the member directory.'));
      }

      this.registrations = await registrationsResponse.json();
      this.members = await membersResponse.json();
      await this.loadRenewals(headers);
      await this.loadMemberAddresses(headers);
    } catch (error) {
      this.errorMessage =
        error instanceof TypeError
          ? 'Could not reach the dashboard service. Please try again.'
          : error instanceof Error
            ? error.message
            : 'Could not load dashboard data.';
    } finally {
      this.loading = false;
      this.changeDetector.markForCheck();
    }
  }

  protected downloadRenewalsExcel(): void {
    if (!this.renewals.length) {
      return;
    }

    try {
      const csv = this.buildRenewalsCsv();
      const blob = new Blob([`\uFEFF${csv}`], {
        type: 'text/csv;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `MAS-renewed-members-${new Date().toISOString().slice(0, 10)}.csv`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      this.renewalErrorMessage =
        error instanceof Error
          ? `Could not create the renewed members download: ${error.message}`
          : 'Could not create the renewed members download.';
      this.changeDetector.markForCheck();
    }
  }

  private async loadRenewals(headers: { Authorization: string }): Promise<void> {
    this.renewalsLoading = true;
    this.renewalErrorMessage = '';
    try {
      const response = await fetch('/api/admin/membership-renewals', {
        headers,
        cache: 'no-store',
      });
      if (!response.ok) {
        throw new Error(
          await this.getApiError(response, 'Could not load renewed members.'),
        );
      }
      this.renewals = await response.json();
    } catch (error) {
      this.renewalErrorMessage =
        error instanceof TypeError
          ? 'Could not reach the renewal service. Renewed members are unavailable.'
          : error instanceof Error
            ? error.message
            : 'Could not load renewed members.';
    } finally {
      this.renewalsLoading = false;
    }
  }

  private async loadMemberAddresses(headers: { Authorization: string }): Promise<void> {
    this.addressErrorMessage = '';
    try {
      const response = await fetch('/api/admin/contact-details-updates', {
        headers,
        cache: 'no-store',
      });
      if (!response.ok) {
        throw new Error(await this.getApiError(response, 'Could not load member addresses.'));
      }

      const updates: ContactDetailsUpdate[] = await response.json();
      const updatesByMembership = new Map<string, ContactDetailsUpdate[]>();
      for (const update of updates) {
        const membershipNumber = update.membershipNumber.trim();
        if (membershipNumber) {
          const membershipUpdates = updatesByMembership.get(membershipNumber) ?? [];
          membershipUpdates.push(update);
          updatesByMembership.set(membershipNumber, membershipUpdates);
        }
      }

      this.members = this.members.map((member) => {
        const memberUpdates = updatesByMembership.get(member.membershipNumber) ?? [];
        memberUpdates.sort((left, right) =>
          (right.createdAt ?? '').localeCompare(left.createdAt ?? ''),
        );
        const contactUpdate = memberUpdates[0];
        const contactUpdateIsNewer =
          !!contactUpdate &&
          (!member.addressUpdatedAt ||
            (contactUpdate.createdAt ?? '') >= member.addressUpdatedAt);
        if (!contactUpdate) {
          return member;
        }
        const latestText = (select: (update: ContactDetailsUpdate) => string | undefined): string =>
          memberUpdates
            .map((update) => select(update)?.trim())
            .find((value): value is string => Boolean(value)) ?? '';
        const latestAge = (select: (update: ContactDetailsUpdate) => number | null | undefined): number | null =>
          memberUpdates
            .map(select)
            .find((value): value is number => value !== null && value !== undefined) ?? null;
        const spouseName = latestText((update) => update.spouseName);
        const spouseAge = latestAge((update) => update.spouseAge);
        const spousePhone = latestText((update) => update.spousePhone);
        const children = Array.from({ length: 4 }, (_, index) => ({
          name: latestText((update) => update.children?.[index]?.name),
          age: latestAge((update) => update.children?.[index]?.age),
        }));
        const contactDetails = {
          name: contactUpdate.name ?? '',
          phone: contactUpdate.phone ?? '',
          email: latestText((update) => update.email),
          address: latestText((update) => update.address),
          keralaHomeAddress: latestText((update) => update.keralaHomeAddress),
          membershipType: contactUpdate.membershipType,
          spouseName,
          spouseAge,
          spousePhone,
          children,
          consent: contactUpdate.consent ?? false,
          updatedAt: contactUpdate.createdAt ?? '',
        };
        if (!contactUpdateIsNewer) {
          return { ...member, contactDetails };
        }

        const renewalDetails = member.renewalDetails;
        const mergedChildren = Array.from({ length: 4 }, (_, index) => {
          const current = renewalDetails?.children[index];
          const updated = contactDetails.children[index];
          return {
            name: updated?.name?.trim() || current?.name || '',
            age: updated?.age ?? current?.age ?? null,
          };
        });
        const mergedSpouseName = spouseName || renewalDetails?.spouseName || '';
        const mergedSpouseAge = spouseAge ?? renewalDetails?.spouseAge ?? null;
        const mergedSpousePhone = spousePhone || renewalDetails?.spousePhone || '';
        const names = [...member.names];
        if (mergedSpouseName && !names.includes(mergedSpouseName)) {
          names.push(mergedSpouseName);
        }
        for (const child of children) {
          if (child.name && !names.includes(child.name)) {
            names.push(child.name);
          }
        }
        const phones = [...member.phones];
        if (contactDetails.phone && !phones.includes(contactDetails.phone)) {
          phones.unshift(contactDetails.phone);
        }
        if (mergedSpousePhone && !phones.includes(mergedSpousePhone)) {
          phones.push(mergedSpousePhone);
        }
        return {
          ...member,
          names,
          phones,
          email:
            contactDetails.email
              ? contactDetails.email
              : member.email,
          address:
            contactDetails.address
              ? contactDetails.address
              : member.address ?? '',
          contactDetails,
          renewalDetails: {
            membershipType:
              contactDetails.membershipType ?? renewalDetails?.membershipType ?? 'individual',
            membershipHolderName: renewalDetails?.membershipHolderName ?? '',
            mobileNumber: renewalDetails?.mobileNumber ?? '',
            email: renewalDetails?.email ?? member.email,
            address: renewalDetails?.address ?? '',
            memberAge: renewalDetails?.memberAge ?? null,
            spouseName: mergedSpouseName,
            spouseAge: mergedSpouseAge,
            children: mergedChildren,
            otherFamilyMembers: renewalDetails?.otherFamilyMembers ?? '',
            postcode: renewalDetails?.postcode ?? '',
            spousePhone: mergedSpousePhone,
            additionalPhones: renewalDetails?.additionalPhones ?? '',
            phone: renewalDetails?.phone ?? '',
            consent: renewalDetails?.consent ?? false,
          },
        };
      });
    } catch (error) {
      this.addressErrorMessage =
        error instanceof TypeError
          ? 'Could not reach the contact-details service. Member addresses are unavailable.'
          : error instanceof Error
            ? error.message
            : 'Could not load member addresses.';
    }
  }

  private buildCsv(): string {
    const rows: string[][] = [
      [
        'Membership number',
        'Member name(s)',
        'Phone number(s)',
        'Email address',
        'Address',
        'Postcode',
        'Membership type',
        'Renewal membership holder',
        'Renewal submitted at',
        'Renewal mobile number',
        'Renewal email',
        'Renewal address',
        'Member age',
        'Renewal phone',
        'Renewal consent',
        'Contact update name',
        'Contact update membership type',
        'Contact update phone',
        'Contact update email',
        'Contact update address',
        'Kerala home address',
        'Contact update spouse name',
        'Contact update spouse age',
        'Contact update spouse phone',
        'Contact update children',
        'Contact update consent',
        'Contact update submitted at',
        'Spouse name',
        'Spouse age',
        'Spouse phone',
        'Child 1 name',
        'Child 1 age',
        'Child 2 name',
        'Child 2 age',
        'Child 3 name',
        'Child 3 age',
        'Child 4 name',
        'Child 4 age',
        'Other family members and ages',
        'Additional phone numbers',
        'Application timestamp',
        'Application email address',
        'Application membership type',
        'Application payment status',
        'Application payment date',
        'Application membership holder',
        'Application member age',
        'Application spouse name',
        'Application spouse age',
        'Application child 1 name',
        'Application child 1 age',
        'Application child 2 name',
        'Application child 2 age',
        'Application child 3 name',
        'Application child 3 age',
        'Application child 4 name',
        'Application child 4 age',
        'Application other family members',
        'Application UK home address',
        'Application UK post code',
        'Application Kerala home address',
        'Application phone number',
        'Application spouse phone number',
        'Application additional phone numbers',
        'Application declaration',
      ],
      ...this.members.map((member) => [
        member.membershipNumber,
        member.names.join(', '),
        member.phones.join(', '),
        member.email,
        member.address ?? '',
        member.renewalDetails?.postcode ?? '',
        member.renewalDetails?.membershipType ?? '',
        member.renewalDetails?.membershipHolderName ?? '',
        member.addressUpdatedAt ?? '',
        member.renewalDetails?.mobileNumber ?? '',
        member.renewalDetails?.email ?? '',
        member.renewalDetails?.address ?? '',
        member.renewalDetails?.memberAge?.toString() ?? '',
        member.renewalDetails?.phone ?? '',
        member.renewalDetails?.consent ? 'Agreed' : '',
        member.contactDetails?.name ?? '',
        member.contactDetails?.membershipType ?? '',
        member.contactDetails?.phone ?? '',
        member.contactDetails?.email ?? '',
        member.contactDetails?.address ?? '',
        member.contactDetails?.keralaHomeAddress ?? '',
        member.contactDetails?.spouseName ?? '',
        member.contactDetails?.spouseAge?.toString() ?? '',
        member.contactDetails?.spousePhone ?? '',
        member.contactDetails?.children
          .map((child) =>
            [child.name, child.age === null ? '' : `age ${child.age}`]
              .filter(Boolean)
              .join(' '),
          )
          .filter(Boolean)
          .join('; ') ?? '',
        member.contactDetails?.consent ? 'Agreed' : '',
        member.contactDetails?.updatedAt ?? '',
        member.renewalDetails?.spouseName ?? '',
        member.renewalDetails?.spouseAge?.toString() ?? '',
        member.renewalDetails?.spousePhone ?? '',
        ...Array.from({ length: 4 }, (_, index) => [
          member.renewalDetails?.children[index]?.name ?? '',
          member.renewalDetails?.children[index]?.age?.toString() ?? '',
        ]).flat(),
        member.renewalDetails?.otherFamilyMembers ?? '',
        member.renewalDetails?.additionalPhones ?? '',
        member.newMembershipApplication?.createdAt ?? '',
        member.newMembershipApplication?.email ?? '',
        member.newMembershipApplication?.membershipType ?? '',
        member.newMembershipApplication?.paymentStatus ?? '',
        member.newMembershipApplication?.paymentDate ?? '',
        member.newMembershipApplication?.membershipHolderName ?? '',
        member.newMembershipApplication?.memberAge.toString() ?? '',
        member.newMembershipApplication?.spouseName ?? '',
        member.newMembershipApplication?.spouseAge?.toString() ?? '',
        ...Array.from({ length: 4 }, (_, index) => [
          member.newMembershipApplication?.children[index]?.name ?? '',
          member.newMembershipApplication?.children[index]?.age?.toString() ?? '',
        ]).flat(),
        member.newMembershipApplication?.otherFamilyMembers ?? '',
        member.newMembershipApplication?.address ?? '',
        member.newMembershipApplication?.postcode ?? '',
        member.newMembershipApplication?.keralaHomeAddress ?? '',
        member.newMembershipApplication?.phone ?? '',
        member.newMembershipApplication?.spousePhone ?? '',
        member.newMembershipApplication?.additionalPhones ?? '',
        member.newMembershipApplication?.consent ? 'Agreed' : '',
      ]),
    ];

    return rows
      .map((row) =>
        row
          .map((value) => {
            const safeValue = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
            return `"${safeValue.replace(/"/g, '""')}"`;
          })
          .join(','),
      )
      .join('\r\n');
  }

  private buildRenewalsCsv(): string {
    const rows: (string | number)[][] = [
      [
        'Membership number',
        'Membership holder',
        'Membership type',
        'Member age',
        'Email address',
        'Phone number',
        'Directory mobile number',
        'UK home address',
        'UK post code',
        'Spouse full name',
        'Spouse age',
        'Spouse phone',
        'Children',
        'Other family members and ages',
        'Additional phone numbers',
        'Declaration',
        'Renewal submitted at',
      ],
      ...this.renewals.map((renewal) => [
        renewal.membershipNumber,
        renewal.membershipHolderName,
        renewal.membershipType === 'family' ? 'Family (£30)' : 'Individual (£20)',
        renewal.memberAge,
        renewal.email,
        renewal.phone,
        renewal.mobileNumber ?? '',
        renewal.address,
        renewal.postcode,
        renewal.spouseName,
        renewal.spouseAge ?? '',
        renewal.spousePhone,
        renewal.children
          .filter((child) => child.name)
          .map((child) => `${child.name}${child.age === null ? '' : ` (age ${child.age})`}`)
          .join('; '),
        renewal.otherFamilyMembers,
        renewal.additionalPhones,
        renewal.consent ? 'Agreed' : 'Not agreed',
        renewal.createdAt,
      ]),
    ];

    return rows
      .map((row) =>
        row
          .map((value) => {
            const text = String(value);
            const safeText = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
            return `"${safeText.replace(/"/g, '""')}"`;
          })
          .join(','),
      )
      .join('\r\n');
  }

  private async getApiError(response: Response, fallback: string): Promise<string> {
    try {
      const result: { message?: unknown } = await response.json();
      if (typeof result.message === 'string' && result.message) {
        return result.message;
      }
    } catch {
      if (response.status === 404) {
        return 'Dashboard API route was not found (HTTP 404). Check the deployment configuration.';
      }
    }
    return `${fallback} (HTTP ${response.status}).`;
  }

  private async readAuthResponse(response: Response): Promise<string> {
    let result: unknown;
    try {
      result = await response.json();
    } catch {
      throw new Error(`The authentication service returned an invalid response (HTTP ${response.status}).`);
    }
    if (!isRecord(result)) {
      throw new Error(`The authentication service returned an invalid response (HTTP ${response.status}).`);
    }
    const message = result['message'];
    if (!response.ok) {
      throw new Error(
        typeof message === 'string' ? message : `Request failed (HTTP ${response.status}).`,
      );
    }
    if (typeof message !== 'string') {
      throw new Error('The authentication service returned an invalid response.');
    }
    return message;
  }

}

  function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }
