<?php
// drush php:script setup2.php -- <with|without> <out.json>. Adds accounts that hold two permissions at once and an own unpublished node each, and lists every node, media item, block and term by id. Run once per site.
use Drupal\node\Entity\Node; use Drupal\path_alias\Entity\PathAlias; use Drupal\user\Entity\{Role, User};
[$site, $out] = $extra; $etm = \Drupal::entityTypeManager(); $repo = \Drupal::service('entity.repository');
$fx = json_decode(file_get_contents(dirname($out, 2) . "/raw/setup-$site.json"), TRUE);
$known = array_keys(\Drupal::service('user.permissions')->getPermissions()); $o = ['accounts' => []];
foreach (['y0' => ['administer nodes', 'view any unpublished content'], 'y2' => ['administer nodes', 'view own unpublished content']] as $id => $p) {
  if (array_diff($p, $known)) continue;
  if (!Role::load("probe_$id")) Role::create(['id' => "probe_$id", 'label' => 'Probe: ' . implode(' + ', $p), 'permissions' => $p])->save();
  if (!$u = user_load_by_name("acc_$id")) { $u = User::create(['name' => "acc_$id", 'mail' => "$id@example.com", 'pass' => getenv('PROBE_PASSWORD'), 'status' => 1, 'preferred_langcode' => '', 'roles' => ["probe_$id"]]); $u->save(); }
  $own = $etm->getStorage('node')->loadByProperties(['title' => "Own plain of $id"]);
  $n = $own ? reset($own) : Node::create(['type' => 'probe_plain', 'title' => "Own plain of $id", 'uid' => $u->id(), 'status' => 0, 'langcode' => 'en']); if (!$own) $n->save();
  $o['accounts'][implode(' + ', $p)] = ['account' => "acc_$id", 'own_plain' => $n->uuid()];
}
foreach (['node' => 'nid', 'media' => 'mid', 'block_content' => 'id', 'taxonomy_term' => 'tid'] as $t => $k)
  foreach ($etm->getStorage($t)->loadMultiple() as $e) $o['entities'][$t][$e->uuid()] = ['id' => $e->id(), 'bundle' => $e->bundle(), 'published' => $e->isPublished(), 'label' => $e->label(), 'uid' => $e instanceof \Drupal\user\EntityOwnerInterface ? $e->getOwnerId() : NULL];
foreach (\Drupal::entityTypeManager()->getStorage('user')->loadMultiple() as $u) $o['uids'][$u->getAccountName()] = $u->id();
file_put_contents($out, json_encode($o, JSON_PRETTY_PRINT)); echo "ok\n";
