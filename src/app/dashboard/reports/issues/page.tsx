import { redirect } from 'next/navigation';

export default function LegacyIssuesRedirectPage() {
  redirect('/dashboard/reports');
}
