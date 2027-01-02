<?php

/**
 * @file
 * The content of a site that a recording is measured on. All of it is made up.
 *
 * Run by site.sh through drush, first with `model` and then with `content` and
 * the number of nodes. The same number gives the same content, with the same
 * ids and UUIDs, on every run.
 */

use Drupal\content_translation\ContentTranslationManagerInterface;
use Drupal\field\Entity\FieldConfig;
use Drupal\field\Entity\FieldStorageConfig;
use Drupal\file\Entity\File;
use Drupal\language\Entity\ConfigurableLanguage;
use Drupal\media\Entity\Media;
use Drupal\menu_link_content\Entity\MenuLinkContent;
use Drupal\node\Entity\Node;
use Drupal\node\Entity\NodeType;
use Drupal\taxonomy\Entity\Term;
use Drupal\taxonomy\Entity\Vocabulary;
use Drupal\user\Entity\User;
use Drupal\views\Entity\View;

const SEED = 20260101;
const TYPES = ['article', 'page', 'event', 'project'];
const WORDS = 'harbour lantern meadow copper winter signal garden timber river market castle bridge summer window planet orange silver forest letter engine island mirror pocket ribbon saddle tunnel valley walnut yellow anchor basket candle desert ember feather granite hollow jacket kettle ladder magnet needle orchard pepper quarry rocket shelter thunder velvet willow';

[$phase, $count] = [$extra[0] ?? '', (int) ($extra[1] ?? 0)];

/** A UUID made from a name, so that two builds of a site have the same. */
$uuid = static function (string $name): string {
  $hash = hash('sha256', SEED . $name);
  return substr($hash, 0, 8) . '-' . substr($hash, 8, 4) . '-4' . substr($hash, 13, 3) . '-a' . substr($hash, 17, 3) . '-' . substr($hash, 20, 12);
};

if ($phase === 'model') {
  // The profile gives a visitor no content to read.
  foreach (['anonymous', 'authenticated'] as $role) {
    user_role_grant_permissions($role, ['access content', 'view media']);
  }
  foreach (TYPES as $type) {
    NodeType::create(['type' => $type, 'name' => ucfirst($type)])->save();
  }
  foreach (['category' => 'Category', 'tags' => 'Tags'] as $vid => $name) {
    Vocabulary::create(['vid' => $vid, 'name' => $name])->save();
  }
  $fields = [
    'body' => ['text_with_summary', [], []],
    'field_tags' => ['entity_reference', ['target_type' => 'taxonomy_term'], ['handler_settings' => ['target_bundles' => ['tags' => 'tags']]]],
    'field_intro' => ['string_long', [], []],
    'field_picture' => ['entity_reference', ['target_type' => 'media'], ['handler_settings' => ['target_bundles' => ['image' => 'image']]]],
    'field_downloads' => ['entity_reference', ['target_type' => 'media'], ['handler_settings' => ['target_bundles' => ['document' => 'document']]]],
    'field_category' => ['entity_reference', ['target_type' => 'taxonomy_term'], ['handler_settings' => ['target_bundles' => ['category' => 'category']]]],
    'field_related' => ['entity_reference', ['target_type' => 'node'], ['handler_settings' => ['target_bundles' => array_combine(TYPES, TYPES)]]],
    'field_starts' => ['datetime', ['datetime_type' => 'datetime'], []],
  ];
  foreach ($fields as $name => [$kind, $storage, $settings]) {
    FieldStorageConfig::create(['field_name' => $name, 'entity_type' => 'node', 'type' => $kind, 'settings' => $storage, 'cardinality' => in_array($name, ['field_related', 'field_tags']) ? -1 : 1])->save();
    foreach (['field_starts' => ['event'], 'field_tags' => ['article']][$name] ?? TYPES as $type) {
      FieldConfig::create(['field_name' => $name, 'entity_type' => 'node', 'bundle' => $type, 'label' => ucfirst(str_replace('field_', '', $name)), 'settings' => $settings])->save();
    }
  }
  View::load('promoted_content')->enable()->save();
  ConfigurableLanguage::createFromLangcode('fr')->save();
  $manager = \Drupal::service('content_translation.manager');
  assert($manager instanceof ContentTranslationManagerInterface);
  foreach (TYPES as $type) {
    $manager->setEnabled('node', $type, TRUE);
  }
  return;
}
if ($phase !== 'content' || $count < 100) {
  throw new InvalidArgumentException('Give `model`, or `content` and a number of nodes from 100.');
}

mt_srand(SEED);
$words = explode(' ', WORDS);
$some = static function (int $number) use ($words): string {
  $text = [];
  for ($i = 0; $i < $number; $i++) {
    $text[] = $words[mt_rand(0, count($words) - 1)];
  }
  return ucfirst(implode(' ', $text));
};
$paragraphs = static function (int $number) use ($some): string {
  $html = '';
  for ($i = 0; $i < $number; $i++) {
    $html .= '<p>' . $some(mt_rand(40, 90)) . ".</p>\n";
  }
  return $html;
};

/** Saves many entities, some to a transaction, and forgets them. */
$each = static function (string $what, int $number, callable $save): array {
  $ids = [];
  for ($i = 0; $i < $number; $i += 100) {
    $transaction = \Drupal::database()->startTransaction();
    for ($n = $i; $n < min($i + 100, $number); $n++) {
      $ids[] = (int) $save($n + 1);
    }
    unset($transaction);
    \Drupal::service('entity.memory_cache')->deleteAll();
    if ($i % 5000 === 0) {
      print "$what: " . count($ids) . " of $number\n";
    }
  }
  return $ids;
};

$users = $each('users', max(10, intdiv($count, 200)), static function (int $n) use ($uuid): int {
  $user = User::create(['uuid' => $uuid("user$n"), 'name' => "editor-$n", 'mail' => "editor-$n@example.com", 'status' => 1, 'roles' => ['content_editor']]);
  $user->save();
  return $user->id();
});
User::create(['uuid' => $uuid('recorder'), 'name' => 'recorder', 'mail' => 'recorder@example.com', 'status' => 1, 'roles' => ['administrator']])->save();

$term = static fn (string $vid): callable => static function (int $n) use ($uuid, $vid, $some): int {
  $term = Term::create(['uuid' => $uuid("$vid$n"), 'vid' => $vid, 'name' => $some(2) . " $n", 'path' => ['alias' => "/$vid/$n"]]);
  $term->save();
  return $term->id();
};
$categories = $each('categories', 12, $term('category'));
$tags = $each('tags', max(20, intdiv($count, 50)), $term('tags'));

// A few pictures are drawn in three sizes. Each file is one of them with bytes of its own after its end.
$pictures = [];
foreach ([[800, 600], [1600, 1000], [3000, 2000]] as [$width, $height]) {
  for ($i = 0; $i < 4; $i++) {
    $small = imagecreatetruecolor(intdiv($width, 5), intdiv($height, 5));
    for ($x = 0; $x < imagesx($small); $x++) {
      for ($y = 0; $y < imagesy($small); $y++) {
        imagesetpixel($small, $x, $y, mt_rand(0, 0xFFFFFF));
      }
    }
    $large = imagescale($small, $width, $height, IMG_BICUBIC);
    ob_start();
    imagejpeg($large, NULL, 60);
    $pictures[$width][] = ['bytes' => ob_get_clean(), 'width' => $width, 'height' => $height];
  }
}
$file = static function (string $path, string $bytes) use ($uuid, $users): File {
  $uri = 'public://' . $path;
  $folder = dirname($uri);
  \Drupal::service('file_system')->prepareDirectory($folder, 1);
  file_put_contents($uri, $bytes);
  $file = File::create(['uuid' => $uuid($uri), 'uri' => $uri, 'uid' => $users[0], 'status' => 1]);
  $file->save();
  return $file;
};
$images = $each('images', intdiv($count, 10), static function (int $n) use ($uuid, $file, $pictures, $some, $users): int {
  // Six in ten are small, three are of a middle size and one is large.
  $width = [800, 800, 800, 800, 800, 800, 1600, 1600, 1600, 3000][$n % 10];
  $picture = $pictures[$width][$n % 4];
  $entity = $file('pictures/' . intdiv($n, 500) . "/picture-$n.jpg", $picture['bytes'] . "scale $n");
  $media = Media::create([
    'uuid' => $uuid("image$n"),
    'bundle' => 'image',
    'name' => "Picture $n",
    'uid' => $users[$n % count($users)],
    'field_media_image' => ['target_id' => $entity->id(), 'alt' => $some(5), 'width' => $picture['width'], 'height' => $picture['height']],
  ]);
  $media->save();
  return $media->id();
});
$documents = $each('documents', intdiv($count, 100), static function (int $n) use ($uuid, $file, $users): int {
  $entity = $file("reports/report-$n.pdf", "%PDF-1.4\n" . str_repeat("scale $n\n", mt_rand(10000, 200000)));
  $media = Media::create(['uuid' => $uuid("document$n"), 'bundle' => 'document', 'name' => "Report $n", 'uid' => $users[0], 'field_media_document' => ['target_id' => $entity->id()]]);
  $media->save();
  return $media->id();
});

$pick = static fn (array $from): int => $from[mt_rand(0, count($from) - 1)];
$made = [];
$each('nodes', $count, static function (int $n) use ($uuid, $some, $paragraphs, $pick, $users, $categories, $tags, $images, $documents, &$made): int {
  // Six in ten are articles, two are events, one is a page and one is a project. About one in ten is unpublished.
  $type = ['project', 'article', 'article', 'event', 'article', 'article', 'page', 'article', 'event', 'article'][$n % 10];
  $created = 1577836800 + $n * 600;
  $values = [
    'uuid' => $uuid("node$n"),
    'type' => $type,
    'title' => $some(5) . " $n",
    'uid' => $pick($users),
    'status' => mt_rand(1, 10) > 1,
    'promote' => $n % 10 === 1,
    'created' => $created,
    'changed' => $created,
    'path' => ['alias' => "/$type/$n"],
    'body' => ['value' => $paragraphs(mt_rand(3, 8)), 'format' => 'basic_html'],
    'field_intro' => $some(25),
    'field_picture' => $pick($images),
    'field_category' => $pick($categories),
    'field_related' => $made ? array_values(array_unique([$pick($made), $pick($made), $pick($made)])) : [],
  ];
  if ($type === 'article') {
    $values['field_tags'] = array_values(array_unique([$pick($tags), $pick($tags), $pick($tags)]));
  }
  if ($type === 'event') {
    $values['field_starts'] = gmdate('Y-m-d\TH:i:s', $created + 2592000);
  }
  if ($n % 20 === 0) {
    $values['field_downloads'] = $pick($documents);
  }
  $node = Node::create($values);
  // Three in ten have a French translation.
  if (intdiv($n, 100) % 10 < 3) {
    $node->addTranslation('fr', ['title' => "FR {$values['title']}", 'path' => ['alias' => "/$type-fr/$n"]] + array_intersect_key($values, array_flip(['uid', 'status', 'created', 'changed', 'body', 'field_intro'])));
  }
  $node->save();
  // A reference goes to a node that was made before.
  $made[] = (int) $node->id();
  return $node->id();
});

for ($n = 1; $n <= 40; $n++) {
  MenuLinkContent::create([
    'uuid' => $uuid("link$n"),
    'title' => $some(2),
    'menu_name' => 'main',
    'weight' => $n,
    'link' => ['uri' => "entity:node/{$made[$n]}"],
    'parent' => $n > 8 ? 'menu_link_content:' . $uuid('link' . ($n % 8 + 1)) : '',
  ])->save();
}
