import React from "react";
import ReactDOM from "react-dom/client";
import "./styles/calendar.css";
import CalendarApp from "./calendar/CalendarApp";

ReactDOM.createRoot(document.getElementById("calendar-root") as HTMLElement).render(
  <React.StrictMode>
    <CalendarApp />
  </React.StrictMode>
);
