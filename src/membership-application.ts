export type MembershipApplicationChild = {
  name: string;
  age: number | null;
};

export type MembershipApplicationDetails = {
  email: string;
  membershipType: 'individual' | 'family';
  paymentStatus: 'paid' | 'pay-after-submission';
  paymentDate: string | null;
  membershipHolderName: string;
  memberAge: number;
  spouseName: string;
  spouseAge: number | null;
  children: MembershipApplicationChild[];
  otherFamilyMembers: string;
  address: string;
  postcode: string;
  keralaHomeAddress: string;
  phone: string;
  spousePhone: string;
  additionalPhones: string;
  consent: true;
};

export type NewMembershipApplication = MembershipApplicationDetails & {
  id: string;
  createdAt: string;
  membershipNumber?: string;
};
