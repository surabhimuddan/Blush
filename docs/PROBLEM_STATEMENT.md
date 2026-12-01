# Guided help that lives on the real page

## Problem

People get stuck on websites even with instructions open. Tutorials describe a button
somewhere on a screen that has changed, chat assistants answer in text the user must map
back to the page, and automation agents click for the user, which breaks trust and fails on
anything that needs the user's own choices. Every new user also pays for the same guesswork:
the same "where is the setting?" question is planned from scratch again and again.

## What we are building

KoiPilot is a Chrome extension with a guide called Blush, a pink pixel fish. The user types or
says a goal, Blush swims to the right control on the live page and explains the step, and the
user makes every click. The extension checks the result locally, page by page, and only a
verified run is saved as a route. The next person with the same goal replays that route with
zero AI planning calls.

- Guidance on the real page: Blush circles the control and shows a short hint
- The user stays in control: Blush never clicks or types
- Local verification of each step before moving on
- Verified routes are shared and replayed without new AI calls
- Multi-page tasks resume after each page load
- Privacy: form values never leave the browser; only control roles and labels are sent
- Optional spoken hints

## Users

Students and first-time users of complex web consoles (cloud labs, developer platforms,
government and banking portals) who know what they want to do but not where to click.

## Success looks like

A real multi-step task on a live site (for example GitHub → profile → Settings → Accessibility)
completed with guidance, verified, and replayed by a second user with zero planning calls.
