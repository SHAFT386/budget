SHAFT - spending, budgets, reports and net worth (HTML, CSS, JS, PHP, MySQL). Works offline.

SETUP (XAMPP / WAMP / any PHP + MySQL host)
1. Copy the "shaft" folder into htdocs (or your web root).
2. Import database.sql in phpMyAdmin. It creates the database and four tables.
   (Upgrading from the first version? Run the two ALTER lines at the bottom of database.sql first.)
3. Edit api/config.php if your MySQL user or password differ.
4. Open http://localhost/shaft/ on the computer, or http://<computer-IP>/shaft/ on your phone.

INSTALL ON PHONE
Offline use and "Add to Home screen" need HTTPS (or localhost). Open the app once online, then add it to the home screen.

OFFLINE
Everything is saved on the phone first and synced to MySQL when a connection returns.
A dot beside an entry means it is waiting to sync. CSV and PDF exports are made on the phone, so they work offline too.

LOGO AND FIRST-RUN FORM
The logo is logo.jpeg in this folder. Replace that file to change it (the header shows it at about 130px wide).
The first time Shaft opens it asks for name, country and currency. Tap the round initial at the top right to edit them later.
The currency you choose is used for every amount, chart and export.
If you imported an earlier database.sql, run it again: it only adds the new "profile" table.
