import type { DemoState } from "@soho/contracts";

const org = "demo-soho-india";
const stamp = "2026-12-16T09:00:00.000Z";
const base = (id: string) => ({ id, organisationId: org, createdAt: stamp, updatedAt: stamp });

export const DEMO_STATE: DemoState = {
  parties: [
    { ...base("party-1"), name: "Aarav Systems Pvt. Ltd.", type: "Customer", email: "finance@aarav.example", phone: "+91 80 4100 1000", gstin: "29AABCU9603R1ZM", city: "Bengaluru", balance: "184000.00", paymentTerms: "Net 30" },
    { ...base("party-2"), name: "Nila Works Studio", type: "Customer", email: "accounts@nilaworks.example", phone: "+91 22 4100 2000", gstin: "27AAFCN1234H1Z5", city: "Mumbai", balance: "42600.00", paymentTerms: "Net 15" },
    { ...base("party-3"), name: "Kaveri Office Supply", type: "Vendor", email: "orders@kaverisupply.example", phone: "+91 80 4000 3000", gstin: "29AAECK3388L1ZX", city: "Bengaluru", balance: "28100.00", paymentTerms: "Net 30" },
  ],
  items: [
    { ...base("item-1"), name: "Workspace annual plan", sku: "SVC-ANNUAL", kind: "Service", unit: "year", hsnSac: "998314", taxRate: 18, price: "240000.00", cost: "0.00", stock: 0, reorderPoint: 0 },
    { ...base("item-2"), name: "Ergonomic task chair", sku: "FUR-204", kind: "Product", unit: "pcs", hsnSac: "940139", taxRate: 18, price: "18500.00", cost: "12200.00", stock: 42, reorderPoint: 12 },
    { ...base("item-3"), name: "USB-C docking station", sku: "IT-118", kind: "Product", unit: "pcs", hsnSac: "847180", taxRate: 18, price: "9600.00", cost: "6300.00", stock: 8, reorderPoint: 10 },
    { ...base("item-4"), name: "Onboarding workshop", sku: "SVC-ONBOARD", kind: "Service", unit: "session", hsnSac: "998313", taxRate: 18, price: "32000.00", cost: "0.00", stock: 0, reorderPoint: 0 },
  ],
  warehouses: [
    { ...base("wh-1"), name: "Bengaluru HQ", code: "BLR-HQ", city: "Bengaluru", state: "Karnataka", stateCode: "29" },
    { ...base("wh-2"), name: "Mumbai Store", code: "MUM-ST", city: "Mumbai", state: "Maharashtra", stateCode: "27" },
    { ...base("wh-3"), name: "Chennai Hub", code: "MAA-HUB", city: "Chennai", state: "Tamil Nadu", stateCode: "33" },
  ],
  invoices: [
    { ...base("inv-1"), number: "INV-2026-0148", customer: "Aarav Systems Pvt. Ltd.", issuedOn: "2026-12-12", dueOn: "2027-01-11", status: "Sent", subtotal: "240000.00", tax: "43200.00", total: "283200.00", paid: "0.00", taxType: "CGST_SGST" },
    { ...base("inv-2"), number: "INV-2026-0147", customer: "Nila Works Studio", issuedOn: "2026-12-10", dueOn: "2026-12-25", status: "Partially paid", subtotal: "80000.00", tax: "14400.00", total: "94400.00", paid: "51800.00", taxType: "IGST" },
    { ...base("inv-3"), number: "INV-2026-0146", customer: "Aarav Systems Pvt. Ltd.", issuedOn: "2026-12-08", dueOn: "2026-12-08", status: "Paid", subtotal: "32000.00", tax: "5760.00", total: "37760.00", paid: "37760.00", taxType: "CGST_SGST" },
    { ...base("inv-4"), number: "INV-2026-0145", customer: "Nila Works Studio", issuedOn: "2026-11-28", dueOn: "2026-12-13", status: "Overdue", subtotal: "42000.00", tax: "7560.00", total: "49560.00", paid: "0.00", taxType: "IGST" },
  ],
  estimates: [
    { ...base("est-1"), number: "EST-2026-039", customer: "Meridian Health", date: "2026-12-15", validUntil: "2027-01-15", status: "Sent", total: "218300.00" },
    { ...base("est-2"), number: "EST-2026-038", customer: "Fieldnote Labs", date: "2026-12-13", validUntil: "2027-01-12", status: "Accepted", total: "755200.00" },
  ],
  bills: [
    { ...base("bill-1"), number: "BILL-2026-093", vendor: "Kaveri Office Supply", billDate: "2026-12-10", dueDate: "2027-01-09", status: "Open", total: "354000.00", paid: "0.00" },
    { ...base("bill-2"), number: "BILL-2026-092", vendor: "Summit IT Distribution", billDate: "2026-12-07", dueDate: "2026-12-22", status: "Partially paid", total: "96000.00", paid: "36000.00" },
  ],
  expenses: [
    { ...base("exp-1"), date: "2026-12-15", category: "Travel", description: "Customer onboarding visit", submittedBy: "Ananya Shah", status: "Submitted", amount: "8400.00", tax: "1512.00" },
    { ...base("exp-2"), date: "2026-12-12", category: "Software", description: "Design collaboration seats", submittedBy: "Aditi Kulkarni", status: "Approved", amount: "12800.00", tax: "2304.00" },
  ],
  payments: [
    { ...base("pay-1"), reference: "RCPT-2026-118", party: "Nila Works Studio", direction: "Received", date: "2026-12-15", method: "NEFT", amount: "51800.00", allocated: "51800.00", status: "Allocated" },
    { ...base("pay-2"), reference: "PAY-2026-084", party: "Kaveri Office Supply", direction: "Paid", date: "2026-12-14", method: "Bank transfer", amount: "36000.00", allocated: "36000.00", status: "Allocated" },
  ],
  journals: [
    { ...base("jrnl-1"), number: "JRN-2026-046", date: "2026-12-15", memo: "Monthly workspace subscription accrual", status: "Posted", debit: "118000.00", credit: "118000.00" },
    { ...base("jrnl-2"), number: "JRN-2026-045", date: "2026-12-13", memo: "Office equipment depreciation", status: "Draft", debit: "24000.00", credit: "24000.00" },
  ],
  leads: [
    { ...base("lead-1"), name: "Mira Rao", company: "Meridian Health", email: "mira@meridian.example", source: "Website", owner: "Ananya Shah", status: "Qualified", score: 88 },
    { ...base("lead-2"), name: "Dev Mehta", company: "Fieldnote Labs", email: "dev@fieldnote.example", source: "Referral", owner: "Rohan Das", status: "Contacted", score: 72 },
    { ...base("lead-3"), name: "Isha Nair", company: "Marigold Foods", email: "isha@marigold.example", source: "Event", owner: "Ananya Shah", status: "New", score: 54 },
  ],
  contacts: [
    { ...base("contact-1"), name: "Mira Rao", email: "mira@aarav.example", phone: "+91 80 4100 1222", role: "Finance lead", accountId: "party-1", account: "Aarav Systems Pvt. Ltd." },
    { ...base("contact-2"), name: "Dev Mehta", email: "dev@nilaworks.example", phone: "+91 22 4100 2333", role: "Operations director", accountId: "party-2", account: "Nila Works Studio" },
  ],
  deals: [
    { ...base("deal-1"), name: "Meridian workspace rollout", account: "Meridian Health", stage: "Proposal", value: "1850000.00", probability: 70, owner: "Ananya Shah", closeDate: "2027-01-25" },
    { ...base("deal-2"), name: "Fieldnote renewal", account: "Fieldnote Labs", stage: "Negotiation", value: "640000.00", probability: 85, owner: "Rohan Das", closeDate: "2027-01-12" },
    { ...base("deal-3"), name: "Marigold team plan", account: "Marigold Foods", stage: "Needs analysis", value: "425000.00", probability: 35, owner: "Ananya Shah", closeDate: "2027-02-05" },
    { ...base("deal-4"), name: "Kiteworks support desk", account: "Kiteworks India", stage: "Qualification", value: "298000.00", probability: 20, owner: "Rohan Das", closeDate: "2027-02-18" },
  ],
  activities: [
    { ...base("activity-1"), type: "Meeting", subject: "Proposal review", record: "Aarav Systems Pvt. Ltd.", recordId: "party-1", owner: "Ananya Shah", due: "2026-12-17 10:30", status: "Upcoming", notes: "Review workspace rollout proposal." },
    { ...base("activity-2"), type: "Call", subject: "Renewal conversation", record: "Nila Works Studio", recordId: "party-2", owner: "Rohan Das", due: "2026-12-16 15:00", status: "Completed", notes: "Synthetic demonstration activity." },
  ],
  employees: [
    { ...base("emp-1"), name: "Ananya Shah", title: "Account Executive", department: "Sales", manager: "Priya Menon", email: "ananya@soho.example", status: "Active", location: "Bengaluru", salaryBand: "B2" },
    { ...base("emp-2"), name: "Rohan Das", title: "Customer Success Lead", department: "Customer Success", manager: "Priya Menon", email: "rohan@soho.example", status: "Active", location: "Mumbai", salaryBand: "B3" },
    { ...base("emp-3"), name: "Aditi Kulkarni", title: "Product Designer", department: "Product", manager: "Karan Rao", email: "aditi@soho.example", status: "On leave", location: "Pune", salaryBand: "B2" },
    { ...base("emp-4"), name: "Kabir Iyer", title: "Support Specialist", department: "Customer Success", manager: "Rohan Das", email: "kabir@soho.example", status: "Active", location: "Chennai", salaryBand: "B1" },
  ],
  departments: [
    { ...base("dept-1"), name: "Sales", head: "Ananya Shah", employeeCount: 5 },
    { ...base("dept-2"), name: "Customer Success", head: "Rohan Das", employeeCount: 8 },
    { ...base("dept-3"), name: "Product", head: "Karan Rao", employeeCount: 6 },
    { ...base("dept-4"), name: "Operations", head: "Priya Menon", employeeCount: 4 },
  ],
  attendance: [
    { ...base("att-1"), employeeId: "emp-1", employee: "Ananya Shah", date: "2026-12-16", checkIn: "09:02", status: "Present", mode: "Office · Bengaluru" },
    { ...base("att-2"), employeeId: "emp-2", employee: "Rohan Das", date: "2026-12-16", checkIn: "09:14", status: "Present", mode: "Office · Mumbai" },
    { ...base("att-3"), employeeId: "emp-3", employee: "Aditi Kulkarni", date: "2026-12-16", status: "On leave", mode: "Earned leave" },
    { ...base("att-4"), employeeId: "emp-4", employee: "Kabir Iyer", date: "2026-12-16", checkIn: "09:27", status: "Present", mode: "Office · Chennai" },
  ],
  payrollLite: [
    { ...base("payroll-1"), employeeId: "emp-1", period: "2026-12", grossBand: "₹60,000–₹69,999", status: "Estimate only · review required", currency: "INR" },
    { ...base("payroll-2"), employeeId: "emp-2", period: "2026-12", grossBand: "₹70,000–₹79,999", status: "Estimate only · review required", currency: "INR" },
  ],
  leaveRequests: [
    { ...base("leave-1"), employee: "Aditi Kulkarni", type: "Earned leave", from: "2026-12-22", to: "2026-12-24", days: 3, status: "Pending", approver: "Karan Rao" },
    { ...base("leave-2"), employee: "Kabir Iyer", type: "Casual leave", from: "2026-12-19", to: "2026-12-19", days: 1, status: "Approved", approver: "Rohan Das" },
  ],
  movements: [
    { ...base("mov-1"), itemId: "item-2", warehouseId: "wh-1", item: "Ergonomic task chair", warehouse: "Bengaluru HQ", type: "Receipt", quantity: 18, reference: "GRN-2026-081", reason: "Purchase receipt", occurredAt: "2026-12-16T08:12:00.000Z" },
    { ...base("mov-2"), itemId: "item-3", warehouseId: "wh-1", item: "USB-C docking station", warehouse: "Bengaluru HQ", type: "Issue", quantity: -4, reference: "FUL-2026-044", reason: "Customer fulfilment", occurredAt: "2026-12-15T12:20:00.000Z" },
    { ...base("mov-3"), itemId: "item-2", warehouseId: "wh-2", item: "Ergonomic task chair", warehouse: "Mumbai Store", type: "Transfer in", quantity: 6, reference: "TRF-2026-019", reason: "Warehouse transfer", occurredAt: "2026-12-14T10:30:00.000Z" },
  ],
  purchaseOrders: [
    { ...base("po-1"), number: "PO-2026-068", vendorId: "party-3", itemId: "item-2", warehouseId: "wh-1", vendor: "Kaveri Office Supply", expectedOn: "2026-12-20", status: "Part received", total: "354000.00", received: 12, ordered: 18 },
    { ...base("po-2"), number: "PO-2026-067", vendorId: "party-3", itemId: "item-3", warehouseId: "wh-2", vendor: "Summit IT Distribution", expectedOn: "2026-12-18", status: "Ordered", total: "96000.00", received: 0, ordered: 10 },
  ],
  tickets: [
    { ...base("ticket-1"), key: "SD-284", subject: "Invoice export missing GST breakdown", customer: "Aarav Systems Pvt. Ltd.", requester: "Kavya S.", queue: "Billing", assignee: "Kabir Iyer", priority: "High", status: "In progress", firstResponseDue: "2026-12-16T15:30:00.000Z", resolutionDue: "2026-12-18T12:00:00.000Z", updatedAt: stamp },
    { ...base("ticket-2"), key: "SD-283", subject: "Add a second warehouse location", customer: "Nila Works Studio", requester: "Arjun P.", queue: "Product support", assignee: "Rohan Das", priority: "Normal", status: "Pending customer", firstResponseDue: "2026-12-15T12:00:00.000Z", resolutionDue: "2026-12-20T12:00:00.000Z", updatedAt: "2026-12-16T06:45:00.000Z" },
    { ...base("ticket-3"), key: "SD-282", subject: "Team member invite link expired", customer: "Meridian Health", requester: "Mira Rao", queue: "Access", assignee: "Unassigned", priority: "Urgent", status: "Open", firstResponseDue: "2026-12-16T10:30:00.000Z", resolutionDue: "2026-12-17T10:30:00.000Z", updatedAt: "2026-12-16T08:10:00.000Z" },
  ],
  comments: [
    { ...base("comment-1"), ticketId: "ticket-1", author: "Kavya S.", body: "We’re seeing an issue in the invoice preview and need the GST components shown separately.", kind: "Reply", occurredAt: "2026-12-16T08:42:00.000Z" },
    { ...base("comment-2"), ticketId: "ticket-1", author: "Kabir Iyer", body: "I’m checking the tax summary configuration. I’ll share an update shortly.", kind: "Internal note", occurredAt: "2026-12-16T09:05:00.000Z" },
  ],
  projects: [
    { ...base("project-1"), key: "PRJ-24", name: "Meridian onboarding", owner: "Ananya Shah", customer: "Meridian Health", status: "On track", progress: 68, dueDate: "2027-01-16", members: 5 },
    { ...base("project-2"), key: "PRJ-23", name: "Inventory workspace refresh", owner: "Karan Rao", customer: "Internal", status: "At risk", progress: 42, dueDate: "2026-12-29", members: 4 },
    { ...base("project-3"), key: "PRJ-22", name: "Support portal rollout", owner: "Rohan Das", customer: "Internal", status: "On track", progress: 84, dueDate: "2027-01-08", members: 6 },
  ],
  milestones: [
    { ...base("milestone-1"), projectId: "project-1", project: "Meridian onboarding", title: "Customer kickoff", dueDate: "2026-12-18", status: "Complete", owner: "Ananya Shah" },
    { ...base("milestone-2"), projectId: "project-2", project: "Inventory workspace refresh", title: "Import validation", dueDate: "2026-12-23", status: "In progress", owner: "Karan Rao" },
    { ...base("milestone-3"), projectId: "project-1", project: "Meridian onboarding", title: "Pilot review", dueDate: "2027-01-05", status: "Planned", owner: "Rohan Das" },
  ],
  tasks: [
    { ...base("task-1"), key: "SOH-218", title: "Review GST export column mapping", project: "Inventory workspace refresh", assignee: "Karan Rao", status: "In progress", priority: "High", dueDate: "2026-12-18", estimate: 4 },
    { ...base("task-2"), key: "SOH-217", title: "Confirm onboarding checklist with customer", project: "Meridian onboarding", assignee: "Ananya Shah", status: "Review", priority: "Medium", dueDate: "2026-12-19", estimate: 2 },
    { ...base("task-3"), key: "SOH-216", title: "Publish support macros for billing", project: "Support portal rollout", assignee: "Kabir Iyer", status: "Done", priority: "Low", dueDate: "2026-12-15", estimate: 1 },
    { ...base("task-4"), key: "SOH-215", title: "Map warehouse transfer approvals", project: "Inventory workspace refresh", assignee: "Rohan Das", status: "Backlog", priority: "Medium", dueDate: "2026-12-23", estimate: 3 },
  ],
  timeEntries: [
    { ...base("time-1"), taskId: "task-2", task: "Meridian kickoff preparation", user: "Ananya Shah", hours: 2.5, date: "2026-12-16", notes: "Prepared the customer kickoff checklist.", status: "Approved", billable: true },
    { ...base("time-2"), taskId: "task-1", task: "Import mapping review", user: "Karan Rao", hours: 4, date: "2026-12-16", notes: "Reviewed GST and warehouse import mappings.", status: "Submitted", billable: true },
    { ...base("time-3"), taskId: "task-3", task: "Support workflow review", user: "Kabir Iyer", hours: 1.5, date: "2026-12-15", notes: "Validated support macros and escalation notes.", status: "Approved", billable: false },
  ],
  channels: [
    { ...base("channel-1"), name: "general", visibility: "Public", topic: "Company-wide updates", memberCount: 9 },
    { ...base("channel-2"), name: "announcements", visibility: "Public", topic: "Important workspace announcements", memberCount: 9 },
    { ...base("channel-3"), name: "sales", visibility: "Private", topic: "Pipeline and customer conversations", memberCount: 5 },
    { ...base("channel-4"), name: "support", visibility: "Private", topic: "Support queue coordination", memberCount: 4 },
    { ...base("channel-5"), name: "product", visibility: "Public", topic: "Product feedback and delivery", memberCount: 6 },
  ],
  messages: [
    { ...base("msg-1"), channel: "general", sender: "Priya Menon", text: "Morning team — the year-end workspace review is on the calendar for Thursday.", occurredAt: "2026-12-16T08:34:00.000Z", threadCount: 3 },
    { ...base("msg-2"), channel: "sales", sender: "Ananya Shah", text: "Meridian proposal is ready for a final review. I added the tax note and rollout milestones.", occurredAt: "2026-12-16T07:52:00.000Z", threadCount: 2 },
    { ...base("msg-3"), channel: "support", sender: "Kabir Iyer", text: "I’ve added the invoice-export issue to the triage queue and linked the customer record.", occurredAt: "2026-12-16T07:10:00.000Z", threadCount: 0 },
  ],
  mail: [
    { ...base("mail-1"), from: "mira@meridian.example", fromName: "Mira Rao · Meridian Health", subject: "Re: Workspace rollout plan", preview: "Thanks for sharing the outline. Could we confirm the user import window for the first week?", receivedAt: "2026-12-16T08:22:00.000Z", folder: "Inbox", unread: true, linkedRecord: "Meridian onboarding" },
    { ...base("mail-2"), from: "finance@aarav.example", fromName: "Finance · Aarav Systems", subject: "Invoice INV-2026-0148", preview: "Could you send the invoice with the line-wise CGST and SGST summary for our records?", receivedAt: "2026-12-16T07:05:00.000Z", folder: "Inbox", unread: true, linkedRecord: "INV-2026-0148" },
    { ...base("mail-3"), from: "rohan@soho.example", fromName: "Rohan Das", subject: "Support handoff notes", preview: "Sharing a short summary of the open billing and access tickets before tomorrow’s review.", receivedAt: "2026-12-15T16:42:00.000Z", folder: "Inbox", unread: false },
  ],
  audit: [
    { id: "audit-1", organisationId: org, actor: "Ananya Shah", action: "updated", entity: "Deal", entityId: "deal-1", occurredAt: stamp, summary: "Moved Meridian workspace rollout to Proposal" },
    { id: "audit-2", organisationId: org, actor: "Kabir Iyer", action: "created", entity: "Ticket", entityId: "ticket-1", occurredAt: "2026-12-16T08:31:00.000Z", summary: "Created ticket SD-284 in Billing" },
    { id: "audit-3", organisationId: org, actor: "Priya Menon", action: "approved", entity: "Leave request", entityId: "leave-2", occurredAt: "2026-12-16T07:48:00.000Z", summary: "Approved casual leave for Kabir Iyer" },
  ],
};
