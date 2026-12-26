<?php

/**
 * @file
 * Changes the little of LocalGov's demo content that can't be published.
 *
 * Run with: drush php:script publish.php
 *
 * - Its email addresses belong to real councils, parks and companies. Each
 *   keeps the name before the @, at example.com.
 * - The thumbnails of its videos are fetched from YouTube when the content is
 *   installed. A plain picture of the same size takes the place of each.
 * - Its photographs are up to 6,000 pixels wide, and made most of the
 *   package's size. They are shrunk on the site, so the sizes Drupal gives for
 *   a file, and for the image field that holds it, are the preset's own.
 */

const LONGEST = 1200;

$types = \Drupal::entityTypeManager();
$fields = \Drupal::service('entity_field.manager');

// Every value of an entity a visitor could read an address in, whatever its field's type.
$address = '/([a-z0-9._%+-]+)@(?!example\.com\b)[a-z0-9-]+(?:\.[a-z0-9-]+)+/i';
$changed = [];
foreach ($types->getDefinitions() as $type => $definition) {
  if (!$definition->entityClassImplements('\Drupal\Core\Entity\FieldableEntityInterface') || in_array($type, ['user', 'consumer', 'file'])) {
    continue;
  }
  foreach ($types->getStorage($type)->loadMultiple() as $entity) {
    $stale = FALSE;
    foreach ($entity->getFields(FALSE) as $items) {
      $values = $items->getValue();
      $clean = $values;
      array_walk_recursive($clean, function (&$value) use ($address) {
        if (is_string($value)) {
          $value = preg_replace($address, '$1@example.com', $value);
        }
      });
      if ($clean !== $values) {
        $items->setValue($clean);
        $stale = TRUE;
      }
    }
    if ($stale) {
      // Saved as an import is, so the date it was changed stays LocalGov's.
      $entity->setSyncing(TRUE);
      $entity->save();
      $changed[$type] = ($changed[$type] ?? 0) + 1;
    }
  }
}
if (!$changed) {
  throw new \Exception('No email address was changed.');
}

$sizes = [];
$thumbnails = 0;
$factory = \Drupal::service('image.factory');
foreach ($types->getStorage('file')->loadMultiple() as $file) {
  $uri = $file->getFileUri();
  if (!in_array($file->getMimeType(), ['image/jpeg', 'image/png'])) {
    continue;
  }
  $image = $factory->get($uri);
  if (!$image->isValid()) {
    throw new \Exception("$uri is not an image Drupal can read.");
  }
  if (str_starts_with($uri, 'public://oembed_thumbnails/')) {
    $plain = imagecreatetruecolor($image->getWidth(), $image->getHeight());
    imagefill($plain, 0, 0, imagecolorallocate($plain, 90, 98, 104));
    if (!imagejpeg($plain, \Drupal::service('file_system')->realpath($uri), 80)) {
      throw new \Exception("$uri was not replaced.");
    }
    $thumbnails++;
  }
  elseif (max($image->getWidth(), $image->getHeight()) > LONGEST) {
    if (!$image->scale(LONGEST, LONGEST) || !$image->save()) {
      throw new \Exception("$uri was not shrunk.");
    }
    $sizes[$file->id()] = [$image->getWidth(), $image->getHeight()];
  }
  else {
    continue;
  }
  clearstatcache();
  $file->setSize(filesize($uri));
  $file->setSyncing(TRUE);
  $file->save();
}
if (!$sizes || !$thumbnails) {
  throw new \Exception('No photograph was shrunk, or no thumbnail was replaced.');
}

// An image field keeps the width and height it was given.
$updated = 0;
foreach ($fields->getFieldMapByFieldType('image') as $type => $names) {
  foreach ($types->getStorage($type)->loadMultiple() as $entity) {
    $stale = FALSE;
    foreach (array_keys($names) as $name) {
      foreach ($entity->hasField($name) ? $entity->get($name) : [] as $item) {
        if (isset($sizes[$item->target_id])) {
          [$item->width, $item->height] = $sizes[$item->target_id];
          $stale = TRUE;
        }
      }
    }
    if ($stale) {
      $entity->setSyncing(TRUE);
      $entity->save();
      $updated++;
    }
  }
}
echo array_sum($changed) . ' entities with addresses changed, ' . count($sizes) . " photographs shrunk on $updated entities, $thumbnails thumbnails replaced.\n";
