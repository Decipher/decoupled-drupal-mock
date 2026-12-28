<?php

/**
 * @file
 * Counts the times of an install from the day the demo's own dates count from.
 *
 * Run with: drush php:script publish.php <day>
 *
 * The demo gives most of its content a date, and leaves the rest at the moment
 * it is installed. Each such moment is moved to the day given, in the order it
 * came, so content sorts and reads the same in every build.
 */

// An empty day is read as today, so the day is checked before it is read.
$day = preg_match('/^\d{4}-\d\d-\d\d$/', $extra[0] ?? '') ? strtotime($extra[0] . 'T00:00:00Z') : FALSE;
if (!$day) {
  throw new \Exception('Name the day to count from, as 2026-12-28.');
}
$installed = (int) \Drupal::state()->get('install_time');
$types = \Drupal::entityTypeManager();
$moved = [];
foreach ($types->getDefinitions() as $type => $definition) {
  if (!$definition->entityClassImplements('\Drupal\Core\Entity\FieldableEntityInterface')) {
    continue;
  }
  $ids = $types->getStorage($type)->getQuery()->accessCheck(FALSE)->execute();
  foreach ($types->getStorage($type)->loadMultiple($ids) as $entity) {
    $stale = FALSE;
    foreach ($entity->getFieldDefinitions() as $name => $field) {
      if (!in_array($field->getType(), ['created', 'changed', 'timestamp']) || $field->isComputed()) {
        continue;
      }
      $time = (int) $entity->get($name)->value;
      if ($time >= $installed) {
        $entity->set($name, $day + $time - $installed);
        $stale = TRUE;
      }
    }
    if ($stale) {
      // Saved as an import is, so nothing else of it changes.
      if ($entity instanceof \Drupal\Core\Entity\SynchronizableInterface) {
        $entity->setSyncing(TRUE);
      }
      $entity->save();
      $moved[$type] = ($moved[$type] ?? 0) + 1;
    }
  }
}
if (!$moved) {
  throw new \Exception('No time was moved.');
}
echo array_sum($moved) . " entities given times of {$extra[0]}: " . implode(', ', array_keys($moved)) . ".\n";
