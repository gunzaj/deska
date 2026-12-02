import type { Metadata } from "next";
import { CalendarSettings } from "@/components/calendar/calendar-settings";

export const metadata: Metadata = { title: "Settings · Calendar" };

export default function CalendarSettingsPage() {
  return <CalendarSettings />;
}
