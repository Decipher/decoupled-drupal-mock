<?php
// drush php:script setup-extra.php -- <setup.json> <out.json>. Accounts holding 'view media' beside the permission under test, each with an own unpublished media item.
use Drupal\media\Entity\Media; use Drupal\user\Entity\{Role, User};
$fx = json_decode(file_get_contents($extra[0]), TRUE); $o = [];
$tpl = \Drupal::service('entity.repository')->loadEntityByUuid('media', $fx['ids']['media_pub']);
$known = array_keys(\Drupal::service('user.permissions')->getPermissions());
foreach (['view own unpublished media', 'view any unpublished content', 'administer media'] as $i => $p) {
  if (!in_array($p, $known)) continue;
  Role::create(['id' => "probe_x$i", 'label' => "Probe: view media + $p", 'permissions' => ['view media', $p]])->save();
  $u = User::create(['name' => "acc_x$i", 'mail' => "x$i@example.com", 'pass' => getenv('PROBE_PASSWORD'), 'status' => 1, 'preferred_langcode' => '', 'roles' => ["probe_x$i"]]); $u->save();
  $m = $tpl->createDuplicate(); $m->set('name', "Own media x$i")->set('uid', $u->id())->setUnpublished()->save();
  $o[$p] = ['account' => "acc_x$i", 'own' => $m->uuid()];
}
file_put_contents($extra[1], json_encode($o)); echo "ok\n";
