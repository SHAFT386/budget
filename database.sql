CREATE DATABASE IF NOT EXISTS shaft CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE shaft;

CREATE TABLE IF NOT EXISTS transactions (
  id          CHAR(36) PRIMARY KEY,
  type        ENUM('expense','income') NOT NULL,
  amount      DECIMAL(14,2) NOT NULL,
  category    VARCHAR(40) NOT NULL,
  subcategory VARCHAR(40) NOT NULL DEFAULT '',
  note        VARCHAR(255) NOT NULL DEFAULT '',
  tags        VARCHAR(255) NOT NULL DEFAULT '',
  tx_date     DATE NOT NULL,
  deleted     TINYINT(1) NOT NULL DEFAULT 0,
  updated_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_date (tx_date)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS budgets (
  id          CHAR(36) PRIMARY KEY,
  category    VARCHAR(40) NOT NULL,
  subcategory VARCHAR(40) NOT NULL DEFAULT '',
  amount      DECIMAL(14,2) NOT NULL,
  period      ENUM('weekly','monthly','custom') NOT NULL,
  start_date  DATE NOT NULL,
  end_date    DATE NULL,
  rollover    TINYINT(1) NOT NULL DEFAULT 0,
  deleted     TINYINT(1) NOT NULL DEFAULT 0,
  updated_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS accounts (
  id          CHAR(36) PRIMARY KEY,
  name        VARCHAR(60) NOT NULL,
  kind        ENUM('asset','liability') NOT NULL,
  amount      DECIMAL(16,2) NOT NULL DEFAULT 0,
  deleted     TINYINT(1) NOT NULL DEFAULT 0,
  updated_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS snapshots (
  id          CHAR(36) PRIMARY KEY,
  snap_date   DATE NOT NULL,
  net         DECIMAL(18,2) NOT NULL,
  deleted     TINYINT(1) NOT NULL DEFAULT 0,
  updated_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS profile (
  id          CHAR(36) PRIMARY KEY,
  name        VARCHAR(60) NOT NULL,
  country     VARCHAR(60) NOT NULL,
  currency    VARCHAR(10) NOT NULL,
  deleted     TINYINT(1) NOT NULL DEFAULT 0,
  updated_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- Upgrading from the first version of Shaft? Run these two lines once, then the CREATE TABLE statements above add the rest:
-- ALTER TABLE transactions ADD COLUMN subcategory VARCHAR(40) NOT NULL DEFAULT '' AFTER category;
-- ALTER TABLE transactions ADD COLUMN tags VARCHAR(255) NOT NULL DEFAULT '' AFTER note;
