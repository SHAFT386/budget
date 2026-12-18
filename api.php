<?php
// One endpoint: saves changes made on the phone (including offline ones) and returns everything.
require __DIR__ . '/config.php';
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Headers: Content-Type');
if (($_SERVER['REQUEST_METHOD'] ?? '') === 'OPTIONS') { http_response_code(204); exit; }

function fail($code, $msg) { http_response_code($code); echo json_encode(['ok' => false, 'error' => $msg]); exit; }

// client field => [column, type]. Types: e:a|b enum, n+ positive, n0 >=0, n number, d date, d? optional date,
// b bool, s:N required text (max N), o:N optional text (max N)
$ENT = [
  'tx' => ['transactions', [
    'type' => ['type', 'e:expense|income'], 'amount' => ['amount', 'n+'], 'category' => ['category', 's:40'],
    'subcategory' => ['subcategory', 'o:40'], 'note' => ['note', 'o:255'], 'tags' => ['tags', 'o:255'], 'date' => ['tx_date', 'd']]],
  'budgets' => ['budgets', [
    'category' => ['category', 's:40'], 'subcategory' => ['subcategory', 'o:40'], 'amount' => ['amount', 'n+'],
    'period' => ['period', 'e:weekly|monthly|custom'], 'start' => ['start_date', 'd'], 'end' => ['end_date', 'd?'], 'rollover' => ['rollover', 'b']]],
  'accounts' => ['accounts', [
    'name' => ['name', 's:60'], 'kind' => ['kind', 'e:asset|liability'], 'value' => ['amount', 'n0']]],
  'profile' => ['profile', [
    'name' => ['name', 's:60'], 'country' => ['country', 's:60'], 'currency' => ['currency', 's:10']]],
  'snaps' => ['snapshots', [
    'date' => ['snap_date', 'd'], 'net' => ['net', 'n']]],
];

function clean($t, $v) {               // returns false when invalid
    if ($t === 'b') return empty($v) ? 0 : 1;
    if ($t === 'n+') return (is_numeric($v) && $v > 0) ? (float)$v : false;
    if ($t === 'n0') return (is_numeric($v) && $v >= 0) ? (float)$v : false;
    if ($t === 'n')  return is_numeric($v) ? (float)$v : false;
    if ($t === 'd?') return ($v === null || $v === '') ? null : (preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)$v) ? $v : false);
    if ($t === 'd')  return preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)$v) ? $v : false;
    [$k, $arg] = explode(':', $t, 2);
    if ($k === 'e') return in_array($v, explode('|', $arg), true) ? $v : false;
    $s = mb_substr(trim((string)$v), 0, (int)$arg);
    return ($k === 's' && $s === '') ? false : $s;
}

try {
    $pdo = new PDO('mysql:host=' . DB_HOST . ';dbname=' . DB_NAME . ';charset=utf8mb4', DB_USER, DB_PASS, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]);
} catch (PDOException $e) { fail(500, 'Database connection failed'); }

$in = json_decode(file_get_contents('php://input'), true);
$changes = is_array($in['changes'] ?? null) ? $in['changes'] : [];

try {
    $pdo->beginTransaction();
    foreach ($ENT as $kind => [$table, $fields]) {
        $cols = array_map(fn($f) => $f[0], array_values($fields));
        $sql = "INSERT INTO `$table` (`id`," . implode(',', array_map(fn($c) => "`$c`", $cols)) . ",`deleted`) VALUES (:id,"
             . implode(',', array_map(fn($c) => ":$c", $cols)) . ",:deleted) ON DUPLICATE KEY UPDATE "
             . implode(',', array_map(fn($c) => "`$c`=VALUES(`$c`)", $cols)) . ",`deleted`=VALUES(`deleted`)";
        $stmt = $pdo->prepare($sql);
        foreach (($changes[$kind] ?? []) as $row) {
            $id = (string)($row['id'] ?? '');
            if (!preg_match('/^[0-9a-f\-]{36}$/i', $id)) continue;
            $p = [':id' => $id, ':deleted' => empty($row['deleted']) ? 0 : 1];
            foreach ($fields as $name => [$col, $type]) {
                $v = clean($type, $row[$name] ?? null);
                if ($v === false) continue 2;          // skip invalid rows
                $p[":$col"] = $v;
            }
            $stmt->execute($p);
        }
    }
    $pdo->commit();
} catch (PDOException $e) { if ($pdo->inTransaction()) $pdo->rollBack(); fail(500, 'Could not save changes'); }

$data = [];
foreach ($ENT as $kind => [$table, $fields]) {
    $sel = ['`id`'];
    foreach ($fields as $name => [$col, $type]) $sel[] = "`$col` AS `$name`";
    $rows = $pdo->query('SELECT ' . implode(',', $sel) . " FROM `$table` WHERE `deleted` = 0 ORDER BY `updated_at` DESC")->fetchAll();
    foreach ($rows as &$r) foreach ($fields as $name => [$col, $type]) {
        if ($type[0] === 'n') $r[$name] = (float)$r[$name];
        if ($type === 'b') $r[$name] = (bool)$r[$name];
    }
    unset($r);
    $data[$kind] = $rows;
}
echo json_encode(['ok' => true, 'data' => $data]);
