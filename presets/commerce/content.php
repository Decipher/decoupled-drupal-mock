<?php

/**
 * @file
 * What the Commerce preset changes in Commerce Kickstart's demo content.
 *
 * Run with: drush php:script content.php
 *
 * Both changes are the Druxt Commerce demo's own, from its provision script.
 */

$types = \Drupal::entityTypeManager();

// Drupal gives a visitor an inline block by the entity whose layout holds it,
// which it looks up in the block's usage. Kickstart's demo recipe writes the
// layouts and no usage, so JSON:API refuses each of their blocks.
$usage = \Drupal::service('inline_block.usage');
$registered = 0;
foreach (['node', 'commerce_product'] as $type) {
  foreach ($types->getStorage($type)->loadMultiple() as $entity) {
    if (!$entity->hasField('layout_builder__layout')) {
      continue;
    }
    foreach ($entity->get('layout_builder__layout')->getSections() as $section) {
      foreach ($section->getComponents() as $component) {
        $configuration = $component->get('configuration');
        if (str_starts_with($configuration['id'] ?? '', 'inline_block:') && !empty($configuration['block_id'])) {
          $usage->addUsage((int) $configuration['block_id'], $entity);
          $registered++;
        }
      }
    }
  }
}
if (!$registered) {
  throw new \Exception('No layout holds an inline block, so a visitor would read none of them.');
}

// The landing page is Kickstart's own pitch. The demo's says what the store
// shows, credits Centarro, and leaves out the gallery of stock photographs.
$copy = [
  3 => ['cklb_title' => 'Decoupled, and still Drupal'],
  10 => [
    'cklb_text' => [
      'value' => '<p>Everything on this page is Drupal Commerce. The catalogue, the prices, the layout of this very section are all edited in Drupal and served over JSON:API. Nuxt renders it, and Druxt is what maps one to the other.</p><p>Built on <a href="https://www.centarro.io/">Commerce Kickstart</a> by Centarro.</p>',
      'format' => 'basic_html',
    ],
  ],
  4 => ['cklb_cta' => ['uri' => 'https://druxtjs.org', 'title' => 'How Druxt works', 'options' => []]],
];
foreach ($copy as $id => $fields) {
  $block = $types->getStorage('block_content')->load($id);
  foreach ($fields as $name => $value) {
    if (!$block || !$block->hasField($name)) {
      throw new \Exception("Block $id has no $name: Kickstart's landing page is not the one this changes.");
    }
    $block->set($name, $value);
  }
  $block->save();
}
$pages = $types->getStorage('node')->loadByProperties(['type' => 'cklb_landing_page']);
$page = reset($pages);
if (!$page) {
  throw new \Exception("Kickstart's landing page is not on the site.");
}
$layout = $page->get('layout_builder__layout');
foreach (array_reverse($layout->getSections(), TRUE) as $delta => $section) {
  if (($section->getLayoutSettings()['label'] ?? '') === 'Gallery') {
    $layout->removeSection($delta);
  }
}
$page->save();

print "$registered inline block usages registered, and the landing page changed.\n";
