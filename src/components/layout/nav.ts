import {
  Database,
  LayoutDashboard,
  PhoneCall,
  Radar,
  Tags,
  Target,
  UserSquare2,
  Settings,
  Contact,
  type LucideIcon,
} from "lucide-react";
import { ALL_SETTINGS_SECTIONS } from "@/components/settings/sections";

export type NavItem = {
  label: string;
  href: string;
  icon: LucideIcon;
  children?: { label: string; href: string }[];
};

export type NavGroup = { title: string; items: NavItem[] };

/** Main sidebar, in the order given in the CRM specification, grouped for readability. */
export const NAV_GROUPS: NavGroup[] = [
  {
    title: "Overview",
    items: [{ label: "Dashboard", href: "/dashboard", icon: LayoutDashboard }],
  },
  {
    title: "Customers & calls",
    items: [
      { label: "Leads", href: "/leads", icon: UserSquare2 },
      {
        label: "Calls",
        href: "/calls",
        icon: PhoneCall,
        children: [
          { label: "All Calls", href: "/calls" },
          { label: "Missed Calls", href: "/calls/missed" },
          { label: "Call Analysis", href: "/calls/analysis" },
        ],
      },
      {
        label: "Keywords",
        href: "/keywords",
        icon: Tags,
        children: [
          { label: "Services", href: "/keywords/services" },
          { label: "Competitors", href: "/keywords/competitors" },
        ],
      },
      {
        label: "Missed Opportunities",
        href: "/opportunities",
        icon: Target,
        children: [
          { label: "Priority", href: "/opportunities/priority" },
          { label: "Normal", href: "/opportunities/normal" },
        ],
      },
    ],
  },
  {
    title: "Integrations & tracking",
    items: [
      {
        label: "Semble",
        href: "/semble",
        icon: Database,
        children: [
          { label: "Patients", href: "/semble/patients" },
          { label: "Bookings", href: "/semble/bookings" },
          { label: "Call vs Booking", href: "/semble/booking-check" },
        ],
      },
      {
        label: "Tracking",
        href: "/tracking",
        icon: Radar,
        children: [
          { label: "Lead Source", href: "/tracking/sources" },
          { label: "Ads Calls", href: "/tracking/ads-calls" },
        ],
      },
    ],
  },
  {
    title: "Team",
    items: [
      {
        label: "Staff",
        href: "/staff",
        icon: Contact,
        children: [
          { label: "Staff Directory", href: "/staff" },
          { label: "Staff Coaching", href: "/staff/coaching" },
        ],
      },
    ],
  },
];

/** Finds the nav item a path belongs to (used for page titles and icons). */
export function findNavItem(pathname: string) {
  for (const group of [...NAV_GROUPS, { title: "", items: [SETTINGS_NAV_ITEM] }]) {
    for (const item of group.items) {
      if (pathname === item.href || pathname.startsWith(`${item.href}/`)) {
        const child = item.children?.find((c) =>
          c.href === item.href ? pathname === c.href : pathname === c.href || pathname.startsWith(`${c.href}/`),
        );
        return { item, child };
      }
    }
  }
  return undefined;
}

/** The Settings area is opened from the header gear, not the sidebar; this is for breadcrumbs. */
export const SETTINGS_NAV_ITEM: NavItem = {
  label: "Settings",
  href: "/settings",
  icon: Settings,
  children: ALL_SETTINGS_SECTIONS.map((s) => ({ label: s.label, href: `/settings/${s.slug}` })),
};
