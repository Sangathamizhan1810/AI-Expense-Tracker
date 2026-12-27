import pptxgen from "pptxgenjs";

const p = new pptxgen();
p.layout = "LAYOUT_WIDE"; // 13.33 x 7.5
p.title = "AI-Based Expense Tracker";

const NAVY = "1F2A44", TEAL = "14B8A6", LIGHT = "F4F7FB", GREY = "5B6475", WHITE = "FFFFFF", AMBER = "F59E0B";
const F = "Calibri";

function base(title, n) {
  const s = p.addSlide();
  s.background = { color: LIGHT };
  s.addShape(p.ShapeType.rect, { x: 0, y: 0, w: 13.33, h: 1.1, fill: { color: NAVY } });
  s.addText(title, { x: 0.6, y: 0.15, w: 12, h: 0.8, fontFace: F, fontSize: 30, bold: true, color: WHITE });
  s.addShape(p.ShapeType.rect, { x: 0, y: 1.1, w: 13.33, h: 0.07, fill: { color: TEAL } });
  s.addText(`AI-Based Expense Tracker  |  ${n}`, { x: 0.6, y: 7.05, w: 12, h: 0.3, fontFace: F, fontSize: 11, color: GREY });
  return s;
}

function card(s, x, y, w, h, head, body, color = TEAL) {
  s.addShape(p.ShapeType.roundRect, { x, y, w, h, fill: { color: WHITE }, line: { color: "D9E0EA", width: 1 }, rectRadius: 0.1 });
  s.addShape(p.ShapeType.rect, { x, y: y + 0.15, w: 0.09, h: h - 0.3, fill: { color } });
  s.addText(head, { x: x + 0.25, y: y + 0.1, w: w - 0.4, h: 0.5, fontFace: F, fontSize: 18, bold: true, color: NAVY });
  s.addText(body, { x: x + 0.25, y: y + 0.6, w: w - 0.4, h: h - 0.7, fontFace: F, fontSize: 14, color: GREY, valign: "top" });
}

// 1 Title
{
  const s = p.addSlide();
  s.background = { color: NAVY };
  s.addShape(p.ShapeType.rect, { x: 0.6, y: 2.2, w: 0.12, h: 2.2, fill: { color: TEAL } });
  s.addText("AI-Based Expense Tracker", { x: 1, y: 2.1, w: 11.5, h: 1.1, fontFace: F, fontSize: 48, bold: true, color: WHITE });
  s.addText("Type a sentence. The AI does the rest.", { x: 1, y: 3.2, w: 11.5, h: 0.6, fontFace: F, fontSize: 24, color: TEAL });
  s.addText("Mini Project  |  MCA  |  SRM Institute of Science and Technology\nSangathamizhan S (EA2532251010245)  |  Guide: Dr. G. Babu", { x: 1, y: 4.1, w: 11.5, h: 0.9, fontFace: F, fontSize: 16, color: "C9D3E3" });
}

// 2 Problem
{
  const s = base("The Problem", 2);
  s.addText("Where did my money go?", { x: 0.6, y: 1.4, w: 12, h: 0.6, fontFace: F, fontSize: 24, bold: true, color: NAVY });
  card(s, 0.6, 2.2, 3.9, 2.2, "Easy to forget", "Small daily spends (snacks, bus, subscriptions) are never written down.");
  card(s, 4.7, 2.2, 3.9, 2.2, "Too much effort", "Picking a category and typing every detail makes people give up.", AMBER);
  card(s, 8.8, 2.2, 3.9, 2.2, "No warning", "You find out you overspent only at month end, when it is too late.");
  s.addText("Notebooks and UPI messages never give a clear picture.", { x: 0.6, y: 4.9, w: 12, h: 0.6, fontFace: F, fontSize: 18, italic: true, color: GREY });
}

// 3 Solution
{
  const s = base("Our Solution", 3);
  s.addText("A web app that records, categorises and explains your spending.", { x: 0.6, y: 1.4, w: 12, h: 0.6, fontFace: F, fontSize: 22, bold: true, color: NAVY });
  const items = [
    ["1", "Type", "\"Swiggy 250\""],
    ["2", "AI reads", "Food, Rs 250"],
    ["3", "Saved", "Stored in database"],
    ["4", "Checked", "Budget warning"],
    ["5", "Shown", "Charts + insights"],
  ];
  items.forEach((it, i) => {
    const x = 0.6 + i * 2.5;
    s.addShape(p.ShapeType.ellipse, { x: x + 0.55, y: 2.4, w: 0.9, h: 0.9, fill: { color: i === 1 ? AMBER : TEAL } });
    s.addText(it[0], { x: x + 0.55, y: 2.4, w: 0.9, h: 0.9, align: "center", valign: "middle", fontFace: F, fontSize: 26, bold: true, color: WHITE });
    s.addText(it[1], { x, y: 3.45, w: 2, h: 0.4, align: "center", fontFace: F, fontSize: 18, bold: true, color: NAVY });
    s.addText(it[2], { x, y: 3.85, w: 2, h: 0.6, align: "center", fontFace: F, fontSize: 14, color: GREY });
    if (i < 4) s.addText("➜", { x: x + 1.9, y: 2.5, w: 0.6, h: 0.7, align: "center", fontFace: F, fontSize: 28, color: GREY });
  });
  s.addText("Works offline. No paid AI service needed.", { x: 0.6, y: 5.3, w: 12, h: 0.5, fontFace: F, fontSize: 18, color: GREY, italic: true });
}

// 4 Features
{
  const s = base("Main Features", 4);
  card(s, 0.6, 1.5, 3.9, 2.5, "Login & privacy", "Register and log in. Passwords are hashed. You see only your own data.");
  card(s, 4.7, 1.5, 3.9, 2.5, "Smart entry", "Type a sentence or use a form. Edit, delete, filter and export to CSV.", AMBER);
  card(s, 8.8, 1.5, 3.9, 2.5, "Budgets", "Set a monthly limit per category. Warning at 80%, alert above 100%.");
  card(s, 0.6, 4.2, 3.9, 2.5, "Dashboard", "Pie, bar and line charts show spending by category, month and budget.", AMBER);
  card(s, 4.7, 4.2, 3.9, 2.5, "Insights", "Plain sentences like \"Food is 40% higher than last month\".");
  card(s, 8.8, 4.2, 3.9, 2.5, "8 categories", "Food, Travel, Shopping, Bills, Entertainment, Health, Education, Other.", AMBER);
}

// 5 How AI works
{
  const s = base("How the AI Works (Simply)", 5);
  s.addText("Machine learning only understands the text. Code does all the maths.", { x: 0.6, y: 1.4, w: 12, h: 0.6, fontFace: F, fontSize: 20, bold: true, color: NAVY });
  const steps = [
    ["Extract amount", "A regular expression finds the number: 250"],
    ["Words to numbers", "TF-IDF turns \"swiggy\" into numbers the model understands"],
    ["Predict category", "Logistic Regression picks Food with a confidence score"],
    ["Safe fallback", "If confidence is below 0.5, save as \"Other\" and let the user fix it"],
  ];
  steps.forEach((st, i) => {
    const y = 2.2 + i * 1.1;
    s.addShape(p.ShapeType.roundRect, { x: 0.6, y, w: 12.1, h: 0.95, fill: { color: WHITE }, line: { color: "D9E0EA" }, rectRadius: 0.1 });
    s.addShape(p.ShapeType.ellipse, { x: 0.8, y: y + 0.15, w: 0.65, h: 0.65, fill: { color: TEAL } });
    s.addText(String(i + 1), { x: 0.8, y: y + 0.15, w: 0.65, h: 0.65, align: "center", valign: "middle", fontFace: F, fontSize: 20, bold: true, color: WHITE });
    s.addText(st[0], { x: 1.7, y: y + 0.05, w: 3.3, h: 0.85, valign: "middle", fontFace: F, fontSize: 18, bold: true, color: NAVY });
    s.addText(st[1], { x: 5, y: y + 0.05, w: 7.6, h: 0.85, valign: "middle", fontFace: F, fontSize: 15, color: GREY });
  });
  s.addText("Trained on ~300 labelled examples, accuracy target 85% or more.", { x: 0.6, y: 6.55, w: 12, h: 0.4, fontFace: F, fontSize: 14, italic: true, color: GREY });
}

// 6 Architecture
{
  const s = base("System Design: 3 Layers", 6);
  const layers = [
    ["Presentation", "HTML, CSS, JavaScript, Chart.js", "Login, add expense, list, budgets, dashboard", TEAL],
    ["Application", "Python Flask", "Routes, calculations, alerts, calls the AI model", AMBER],
    ["Data", "SQLite + model.joblib", "Users, categories, expenses, budgets, trained model", NAVY],
  ];
  layers.forEach((l, i) => {
    const y = 1.6 + i * 1.7;
    s.addShape(p.ShapeType.roundRect, { x: 1.5, y, w: 10.3, h: 1.4, fill: { color: l[3] }, rectRadius: 0.12 });
    s.addText(l[0], { x: 1.8, y: y + 0.1, w: 4, h: 0.6, fontFace: F, fontSize: 24, bold: true, color: WHITE });
    s.addText(l[1], { x: 1.8, y: y + 0.7, w: 4, h: 0.5, fontFace: F, fontSize: 15, color: WHITE });
    s.addText(l[2], { x: 6, y: y + 0.2, w: 5.6, h: 1, valign: "middle", fontFace: F, fontSize: 16, color: WHITE });
    if (i < 2) s.addText("⇅", { x: 6.2, y: y + 1.35, w: 1, h: 0.4, align: "center", fontFace: F, fontSize: 20, color: GREY });
  });
}

// 7 Database
{
  const s = base("Database (4 Tables)", 7);
  const rows = [
    ["Table", "Main fields"],
    ["users", "id, name, email, password_hash, created_at"],
    ["categories", "id, name (8 fixed categories)"],
    ["expenses", "id, user_id, category_id, amount, expense_date, note"],
    ["budgets", "id, user_id, category_id, month, limit_amount"],
  ];
  s.addTable(
    rows.map((r, i) => r.map((c) => ({ text: c, options: { bold: i === 0, color: i === 0 ? WHITE : NAVY, fill: { color: i === 0 ? NAVY : WHITE }, fontFace: F, fontSize: 16 } }))),
    { x: 0.8, y: 1.6, w: 11.7, colW: [2.8, 8.9], rowH: 0.65, border: { type: "solid", color: "D9E0EA", pt: 1 } }
  );
  s.addText("One user has many expenses and budgets. Each budget belongs to one user, one category and one month.", { x: 0.8, y: 5.2, w: 11.7, h: 0.8, fontFace: F, fontSize: 16, color: GREY, italic: true });
}

// 8 Tech
{
  const s = base("Tools & Technologies", 8);
  const t = [
    ["Python + Flask", "Backend and web routes"],
    ["SQLite", "Simple one-file database"],
    ["scikit-learn", "TF-IDF + Logistic Regression"],
    ["Chart.js", "Pie, bar, line charts"],
    ["HTML / CSS / JS", "Responsive interface"],
    ["Cursor / Antigravity", "AI-assisted coding"],
  ];
  t.forEach((x, i) => card(s, 0.6 + (i % 3) * 4.1, 1.6 + Math.floor(i / 3) * 2.6, 3.9, 2.3, x[0], x[1], i % 2 ? AMBER : TEAL));
}

// 9 Testing
{
  const s = base("Testing", 9);
  card(s, 0.6, 1.5, 3.9, 2.4, "Unit tests", "Amount extraction, budget percentage, category prediction.");
  card(s, 4.7, 1.5, 3.9, 2.4, "Integration tests", "Sentence to prediction to saved expense to budget check to dashboard.", AMBER);
  card(s, 8.8, 1.5, 3.9, 2.4, "User testing", "Classmates use the app and give feedback on speed and clarity.");
  const rows = [
    ["Test", "Input", "Expected"],
    ["Prediction", "\"Swiggy 250\"", "Food, Rs 250"],
    ["Budget", "85% spent", "Warning shown"],
    ["Privacy", "User A opens User B's data", "Access denied"],
    ["Accuracy", "20% test set", ">= 85%"],
  ];
  s.addTable(
    rows.map((r, i) => r.map((c) => ({ text: c, options: { bold: i === 0, color: i === 0 ? WHITE : NAVY, fill: { color: i === 0 ? NAVY : WHITE }, fontFace: F, fontSize: 14 } }))),
    { x: 0.6, y: 4.2, w: 12.1, colW: [3, 5, 4.1], rowH: 0.5, border: { type: "solid", color: "D9E0EA", pt: 1 } }
  );
}

// 10 Conclusion
{
  const s = base("Conclusion & Future Scope", 10);
  card(s, 0.6, 1.5, 5.9, 2.4, "What we achieved", "A working information system: easy entry, AI categories, budgets, charts and insights, with exact calculations.");
  card(s, 6.8, 1.5, 5.9, 2.4, "Limitations", "Manual entry only. Small training data may need retraining. One currency and language.", AMBER);
  card(s, 0.6, 4.1, 12.1, 2.5, "Future scope", "Bank / UPI import  •  Receipt scanning  •  Recurring bills  •  Group expenses  •  Savings forecasts  •  Mobile app  •  Voice entry in Tamil and Hindi");
}

// 11 Thanks
{
  const s = p.addSlide();
  s.background = { color: NAVY };
  s.addText("Thank You", { x: 0, y: 2.6, w: 13.33, h: 1.2, align: "center", fontFace: F, fontSize: 54, bold: true, color: WHITE });
  s.addText("Questions?", { x: 0, y: 3.8, w: 13.33, h: 0.7, align: "center", fontFace: F, fontSize: 26, color: TEAL });
}

await p.writeFile({ fileName: "d:/Vibe Coding Projects/AI Expense Tracker/docs/AI_Expense_Tracker_Presentation.pptx" });
console.log("done");
