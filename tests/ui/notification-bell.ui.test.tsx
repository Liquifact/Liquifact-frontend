import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { vi } from "vitest";

// next/link requires Next.js router context; render it as a plain anchor in tests.
vi.mock("next/link", () => ({
  default: (props) => <a href={props.href} {...(props)}>{props.children}</a>,
}));

import { NotificationsContext } from "@/components/NotificationsProvider";
import { I18nProvider } from "@/lib/i18n/I18nProvider";
import { getDictionary } from "@/lib/i18n/index";
import NotificationBell from "@/components/NotificationBell";

const makeValue = (overrides = {}) => ({
  events: [],
  unreadCount: 0,
  follow: vi.fn(),
  unfollow: vi.fn(),
  isFollowing: vi.fn(() => false),
  markAllRead: vi.fn(),
  permission: "default",
  requestPermission: vi.fn(() => Promise.resolve("granted")),
  supported: true,
  ...overrides,
});

function BellWrapper({ value, locale = "en" }) {
  const dict = getDictionary(locale);
  return (
    <I18nProvider locale={locale} dict={dict}>
      <NotificationsContext.Provider value={value}>
        <NotificationBell />
      </NotificationsContext.Provider>
    </I18nProvider>
  );
}

test("renders bell with unread badge and aria-label reflecting unread count", () => {
  const { rerender } = render(<BellWrapper value={makeValue({ unreadCount: 0 })} />);
  let bell = screen.getByRole("button", { name: /Notifications, 0 unread/i });
  expect(bell).toBeInTheDocument();
  expect(document.querySelector(".unread-badge")).toBeNull();

  rerender(<BellWrapper value={makeValue({ unreadCount: 2 })} />);
  bell = screen.getByRole("button", { name: /Notifications, 2 unread/i });
  expect(bell).toBeInTheDocument();
  expect(document.querySelector(".unread-badge").textContent).toBe("2");
});

test("opens popover on click and lists events with invoice links", () => {
  const value = makeValue({
    unreadCount: 1,
    events: [
      { id: "INV_0002", kind: "funded", vars: { from: "open", to: "funded" }, at: new Date(Date.now() - 60000).toISOString(), message: "INV_0002 is now funded" },
    ],
  });
  render(<BellWrapper value={value} />);

  fireEvent.click(screen.getByRole("button", { name: /Notifications, 1 unread/i }));
  const popover = screen.getByRole("region", { name: /notifications/i });
  expect(popover).toBeInTheDocument();
  expect(screen.getByText(/INV_0002 is now funded/i)).toBeInTheDocument();
  expect(screen.getByText(/ago/)).toBeInTheDocument();
  expect(screen.getByRole("link", { name: /INV_0002 is now funded/i })).toHaveAttribute(
    "href",
    "/marketplace/INV_0002",
  );
});

test("Escape closes the popover and returns focus to the bell", () => {
  render(<BellWrapper value={makeValue({ unreadCount: 1 })} />);
  const bell = screen.getByRole("button", { name: /Notifications, 1 unread/i });
  fireEvent.click(bell);
  expect(screen.getByRole("region", { name: /notifications/i })).toBeInTheDocument();

  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("region", { name: /notifications/i })).not.toBeInTheDocument();
  expect(document.activeElement).toBe(bell);
});

test("renders an empty state when there are no events", () => {
  render(<BellWrapper value={makeValue({ unreadCount: 0 })} />);
  fireEvent.click(screen.getByRole("button", { name: /Notifications, 0 unread/i }));
  expect(screen.getByText(/No notifications yet/i)).toBeInTheDocument();
  expect(screen.getByText(/Follow an invoice/i)).toBeInTheDocument();
});

test("mark all read invokes markAllRead", () => {
  const markAllRead = vi.fn();
  render(<BellWrapper value={makeValue({ unreadCount: 3, markAllRead })} />);
  fireEvent.click(screen.getByRole("button", { name: /Notifications, 3 unread/i }));
  fireEvent.click(screen.getByRole("button", { name: /mark all read/i }));
  expect(markAllRead).toHaveBeenCalledTimes(1);
});

test("browser notification permission is only requested after clicking the toggle", async () => {
  const user = userEvent.setup();
  const value = makeValue({ supported: true, permission: "default" });
  render(<BellWrapper value={value} />);

  fireEvent.click(screen.getByRole("button", { name: /Notifications, 0 unread/i }));
  const toggle = screen.getByRole("switch", { name: /browser notifications/i });
  expect(toggle).toBeInTheDocument();
  expect(toggle).toHaveAttribute("aria-checked", "false");
  expect(value.requestPermission).not.toHaveBeenCalled();

  await user.click(toggle);
  expect(value.requestPermission).toHaveBeenCalledTimes(1);
});

test("keyboard opens popover with Enter and closes with Escape", () => {
  render(<BellWrapper value={makeValue({ unreadCount: 1 })} />);
  const bell = screen.getByRole("button", { name: /Notifications, 1 unread/i });
  fireEvent.keyDown(bell, { key: "Enter" });
  expect(screen.getByRole("region", { name: /notifications/i })).toBeInTheDocument();

  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("region", { name: /notifications/i })).not.toBeInTheDocument();
  expect(document.activeElement).toBe(bell);
});

test("renders bell in Spanish with localized notification events", () => {
  const value = makeValue({
    unreadCount: 2,
    events: [
      { id: "INV_0001", kind: "funded", vars: { from: "open", to: "funded" }, at: new Date(Date.now() - 120000).toISOString(), message: "INV_0001 is now funded" },
      { id: "INV_0002", kind: "progress", vars: { from: "open", to: "open" }, at: new Date(Date.now() - 60000).toISOString(), message: "INV_0002 funding update" },
    ],
  });
  render(<BellWrapper value={value} locale="es" />);
  
  // Check Spanish labels
  const bell = screen.getByRole("button", { name: /Notificaciones, 2 sin leer/i });
  expect(bell).toBeInTheDocument();
  
  fireEvent.click(bell);
  
  // Verify "Mark all read" is in Spanish
  const markAllReadBtn = screen.getByRole("button", { name: /marcar todo como leído/i });
  expect(markAllReadBtn).toBeInTheDocument();
  
  // Verify events are rendered with Spanish translations
  expect(screen.getByText(/está financiada/i)).toBeInTheDocument(); // "is now funded" in Spanish
  expect(screen.getByText(/Actualización de financiación de INV_0002/i)).toBeInTheDocument(); // Spanish event title
  
  // Verify relative time is in Spanish (minutes)
  const allText = screen.getAllByText(/minuto/i);
  expect(allText.length).toBeGreaterThan(0);
});
