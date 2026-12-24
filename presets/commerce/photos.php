<?php

/**
 * @file
 * Shrinks the Commerce preset's photographs to what a storefront shows.
 *
 * Run with: drush php:script photos.php
 *
 * Kickstart's are up to 6,000 pixels wide, and made most of the package's
 * size. They are shrunk on the site, so the sizes Drupal gives for a file and
 * for the image field that holds it are the ones the preset ships.
 */

const LONGEST = 1200;

$types = \Drupal::entityTypeManager();
$factory = \Drupal::service('image.factory');
$sizes = [];
foreach ($types->getStorage('file')->loadMultiple() as $file) {
  if (!in_array($file->getMimeType(), ['image/jpeg', 'image/png'])) {
    continue;
  }
  $image = $factory->get($file->getFileUri());
  if (!$image->isValid()) {
    throw new \Exception($file->getFileUri() . ' is not an image Drupal can read.');
  }
  if (max($image->getWidth(), $image->getHeight()) <= LONGEST) {
    continue;
  }
  if (!$image->scale(LONGEST, LONGEST) || !$image->save()) {
    throw new \Exception($file->getFileUri() . ' was not shrunk.');
  }
  clearstatcache();
  $file->setSize(filesize($file->getFileUri()));
  $file->save();
  $sizes[$file->id()] = [$image->getWidth(), $image->getHeight()];
}
if (!$sizes) {
  throw new \Exception('No photograph was shrunk.');
}

// An image field keeps the width and height it was given.
$updated = 0;
foreach (\Drupal::service('entity_field.manager')->getFieldMapByFieldType('image') as $type => $fields) {
  foreach ($types->getStorage($type)->loadMultiple() as $entity) {
    $stale = FALSE;
    foreach (array_keys($fields) as $name) {
      if (!$entity->hasField($name)) {
        continue;
      }
      foreach ($entity->get($name) as $item) {
        if (isset($sizes[$item->target_id])) {
          [$item->width, $item->height] = $sizes[$item->target_id];
          $stale = TRUE;
        }
      }
    }
    if ($stale) {
      $entity->save();
      $updated++;
    }
  }
}
echo count($sizes) . " photographs shrunk, on $updated entities.\n";
