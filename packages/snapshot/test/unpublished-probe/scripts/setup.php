<?php
// drush php:script setup.php -- <out.json>. Creates roles, accounts and content for the probes. Run once per site.
use Drupal\block_content\Entity\{BlockContent, BlockContentType};
use Drupal\field\Entity\{FieldConfig, FieldStorageConfig};
use Drupal\media\Entity\{Media, MediaType};
use Drupal\node\Entity\{Node, NodeType};
use Drupal\taxonomy\Entity\{Term, Vocabulary};
use Drupal\user\Entity\{Role, User};

$out = $extra[0];
$cm = \Drupal::moduleHandler()->moduleExists('content_moderation');
$fx = ['cm' => $cm, 'accounts' => [], 'ids' => [], 'own' => []];

// The signed-in base is 'access content' and nothing else.
$auth = Role::load('authenticated');
$fx['authenticated_before'] = $auth->getPermissions();
foreach ($auth->getPermissions() as $p) $auth->revokePermission($p);
$auth->grantPermission('access content')->save();
$fx['anonymous'] = Role::load('anonymous')->getPermissions();

// Bundles.
foreach (['article', 'probe_plain'] as $b) if (!NodeType::load($b)) NodeType::create(['type' => $b, 'name' => $b])->save();
Vocabulary::create(['vid' => 'probe_tags', 'name' => 'Probe tags'])->save();
BlockContentType::create(['id' => 'probe_block', 'label' => 'Probe block', 'revision' => 0])->save();
$mt = MediaType::create(['id' => 'probe_media', 'label' => 'Probe media', 'source' => 'file']);
$mt->save();
$sf = $mt->getSource()->createSourceField($mt);
$sf->getFieldStorageDefinition()->save();
$sf->save();
$mt->set('source_configuration', ['source_field' => $sf->getName()] + $mt->get('source_configuration'))->save();
if ($cm) {
  // probe_plain stays without a workflow; article already has one on Umami.
  \Drupal::service('content_translation.manager')->setEnabled('node', 'probe_plain', TRUE);
}

$ref = function ($name, $type, $bundles) {
  FieldStorageConfig::create(['field_name' => $name, 'entity_type' => 'node', 'type' => 'entity_reference', 'cardinality' => -1, 'settings' => ['target_type' => $type]])->save();
  FieldConfig::create(['field_name' => $name, 'entity_type' => 'node', 'bundle' => 'probe_plain', 'label' => $name, 'settings' => ['handler' => 'default:' . $type, 'handler_settings' => $bundles ? ['target_bundles' => array_combine($bundles, $bundles)] : []]])->save();
};
$ref('field_p_node', 'node', ['article', 'probe_plain']);
$ref('field_p_media', 'media', ['probe_media']);
$ref('field_p_block', 'block_content', ['probe_block']);
$ref('field_p_term', 'taxonomy_term', ['probe_tags']);
$ref('field_p_gone1', 'node', ['probe_plain']);
$ref('field_p_gone2', 'node', ['article', 'probe_plain']);
$ref('field_p_user', 'user', []);
if (\Drupal::entityTypeManager()->hasDefinition('consumer')) $ref('field_p_consumer', 'consumer', []);

$user = function ($name, array $roles = []) {
  $u = User::create(['name' => $name, 'mail' => "$name@example.com", 'pass' => getenv('PROBE_PASSWORD'), 'status' => 1, 'preferred_langcode' => '', 'roles' => $roles]);
  $u->save();
  return $u;
};
$author = $user('probe_author');
$fx['author'] = $author->uuid();

$perms = [
  'node' => ['bypass node access', 'view own unpublished content', 'administer nodes', 'administer node published status', 'administer content types', 'access content overview', 'view all revisions', 'edit any article content', 'edit any probe_plain content', 'view any unpublished content', 'view latest version'],
  'media' => ['administer media', 'view own unpublished media', 'view media', 'view all media revisions', 'update any media', 'access media overview', 'administer media types'],
  'block' => ['administer block content', 'access block library', 'view unpublished block content', 'edit any probe_block block content', 'view any probe_block block content history', 'administer blocks'],
  'term' => ['administer taxonomy', 'access taxonomy overview', 'edit terms in probe_tags', 'view all taxonomy revisions'],
  'other' => ['administer site configuration', 'administer users'],
];
$known = array_keys(\Drupal::service('user.permissions')->getPermissions());
$n = 0;
$users = ['none' => $user('acc_none')];
foreach ($perms as $group => $list) foreach ($list as $p) {
  if (!in_array($p, $known, TRUE)) { $fx['absent_permissions'][] = $p; continue; }
  $id = 'probe_' . $n++;
  Role::create(['id' => $id, 'label' => "Probe: $p", 'permissions' => [$p]])->save();
  $users[$p] = $user("acc_$id", [$id]);
}
Role::create(['id' => 'probe_allflag', 'label' => 'Probe is_admin', 'is_admin' => TRUE])->save();
$users['(is_admin role)'] = $user('acc_allflag', ['probe_allflag']);
foreach ($users as $k => $u) $fx['accounts'][$k] = $u->getAccountName();
$fx['accounts']['(uid 1)'] = User::load(1)->getAccountName();
User::load(1)->setPassword(getenv('PROBE_PASSWORD'))->set('preferred_langcode', '')->save();

file_put_contents('public://probe.txt', 'probe');
$file = \Drupal\file\Entity\File::create(['uri' => 'public://probe.txt', 'uid' => $author->id(), 'status' => 1]);
$file->save();

$node = function ($bundle, $pub, $uid, $title, $more = []) use ($cm) {
  $v = ['type' => $bundle, 'title' => $title, 'uid' => $uid, 'langcode' => 'en', 'status' => $pub ? 1 : 0] + $more;
  if ($cm && $bundle === 'article') $v['moderation_state'] = $pub ? 'published' : 'draft';
  $x = Node::create($v); $x->save();
  if ((bool) $x->isPublished() !== (bool) $pub) throw new \Exception("status of $title");
  return $x;
};
$media = function ($pub, $uid, $name) use ($file, $sf) {
  $x = Media::create(['bundle' => 'probe_media', 'name' => $name, 'uid' => $uid, 'status' => $pub, 'langcode' => 'en', $sf->getName() => $file->id()]); $x->save(); return $x;
};
$a = $author->id();
$e = [];
foreach ([1 => 'pub', 0 => 'unpub'] as $pub => $w) {
  $e["article_$w"] = $node('article', $pub, $a, "Probe article $w");
  $e["plain_$w"] = $node('probe_plain', $pub, $a, "Probe plain $w");
  $e["media_$w"] = $media($pub, $a, "Probe media $w");
  $e["block_$w"] = BlockContent::create(['type' => 'probe_block', 'info' => "Probe block $w", 'status' => $pub, 'reusable' => 1, 'revision_user' => $a, 'langcode' => 'en']); $e["block_$w"]->save();
  $e["term_$w"] = Term::create(['vid' => 'probe_tags', 'name' => "Probe term $w", 'status' => $pub, 'langcode' => 'en']); $e["term_$w"]->save();
}
foreach ($users as $k => $u) {
  $fx['own'][$k]['article'] = ($o1 = $node('article', 0, $u->id(), "Own article of $k"))->uuid();
  $fx['own'][$k]['plain'] = ($o2 = $node('probe_plain', 0, $u->id(), "Own plain of $k"))->uuid();
  $fx['own'][$k]['media'] = ($o3 = $media(0, $u->id(), "Own media of $k"))->uuid();
  $own_nodes[] = $o1->id(); $own_nodes[] = $o2->id(); $own_media[] = $o3->id();
}
$gone = $node('probe_plain', 1, $a, 'Probe gone');
$ids = fn (...$k) => array_map(fn ($i) => $e[$i]->id(), $k);
$host = ['field_p_node' => $ids('article_pub', 'article_unpub', 'plain_unpub'), 'field_p_media' => $ids('media_pub', 'media_unpub'), 'field_p_block' => $ids('block_pub', 'block_unpub'), 'field_p_term' => $ids('term_pub', 'term_unpub'),
  'field_p_gone1' => [$gone->id()], 'field_p_gone2' => [$gone->id(), $e['article_pub']->id()], 'field_p_user' => [$a, 1]];
if (\Drupal::entityTypeManager()->hasDefinition('consumer')) {
  $c = \Drupal::entityQuery('consumer')->accessCheck(FALSE)->sort('id')->range(0, 1)->execute();
  $host['field_p_consumer'] = array_values($c);
}
$e['host'] = $node('probe_plain', 1, $a, 'Probe host', $host);
$e['host_own'] = $node('probe_plain', 1, $a, 'Probe host own', ['field_p_node' => $own_nodes, 'field_p_media' => $own_media]);
$gone->delete();

if ($cm) {
  // Both translations in the first save, so the default revision holds both.
  $tr = function ($bundle, $en, $es) use ($a) {
    $m = $bundle === 'article';
    $x = Node::create(['type' => $bundle, 'title' => "T $bundle en=$en es=$es (EN)", 'uid' => $a, 'langcode' => 'en', 'status' => $en] + ($m ? ['moderation_state' => $en ? 'published' : 'draft'] : []));
    $x->addTranslation('es', ['title' => "T $bundle en=$en es=$es (ES)", 'uid' => $a, 'status' => $es] + ($m ? ['moderation_state' => $es ? 'published' : 'draft'] : []));
    $x->save();
    $r = Node::load($x->id());
    return [$r, [(int) $r->isPublished(), (int) $r->getTranslation('es')->isPublished()]];
  };
  foreach (['article', 'probe_plain'] as $b) foreach ([[1, 0], [0, 1]] as [$en, $es]) {
    [$e["tr_{$b}_en{$en}_es{$es}"], $fx['tr_status']["tr_{$b}_en{$en}_es{$es}"]] = $tr($b, $en, $es);
  }
  // The usual editorial order: published English, then a Spanish draft in a later save.
  $x = $node('article', 1, $a, 'T later draft (EN)');
  $s = \Drupal::entityTypeManager()->getStorage('node');
  $t = $s->createRevision($x->addTranslation('es', ['title' => 'T later draft (ES)', 'uid' => $a, 'moderation_state' => 'draft']));
  $t->save();
  $s->resetCache();
  $e['tr_article_later'] = $s->load($x->id());
  $fx['tr_status']['tr_article_later'] = ['default revision has es' => $e['tr_article_later']->hasTranslation('es')];
}
foreach ($e as $k => $x) $fx['ids'][$k] = $x->uuid();
file_put_contents($out, json_encode($fx, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES));
echo "ok\n";
