<?php

/**
 * @file
 * The router the Open Social preset's site is served with, for PHP's own server.
 *
 * Run from the web directory: php -S 127.0.0.1:8913 router.php
 *
 * Core's router looks for a file by its encoded path, so it answers 404 for a
 * name that holds a space, as some of Open Social's files do. This one decodes
 * the path first, and leaves the rest to core's.
 */

$root = getcwd();
$file = realpath($root . rawurldecode((string) parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH)));
if ($file && str_starts_with($file, $root . '/') && is_file($file) && !str_ends_with($file, '.php')) {
  return FALSE;
}
// Core's answer is passed on, as its FALSE has the server serve the path.
return require $root . '/.ht.router.php';
