<?php
// drush php:script setup3.php -- <out.json>. A published article with a later draft in the same language. CM site only, run once.
use Drupal\node\Entity\Node;
$fx = json_decode(file_get_contents(dirname($extra[0], 2) . '/raw/setup-with.json'), TRUE);
$a = \Drupal::service('entity.repository')->loadEntityByUuid('user', $fx['author']);
$n = Node::create(['type' => 'article', 'title' => 'Forward: published title', 'uid' => $a->id(), 'langcode' => 'en', 'moderation_state' => 'published']); $n->save();
$n->setTitle('Forward: draft title'); $n->set('moderation_state', 'draft'); $n->setNewRevision(); $n->save();
$s = \Drupal::entityTypeManager()->getStorage('node'); $s->resetCache(); $d = $s->load($n->id()); $l = $s->loadRevision($s->getLatestRevisionId($n->id()));
file_put_contents($extra[0], json_encode(['uuid' => $n->uuid(), 'nid' => $n->id(), 'default' => [$d->label(), $d->isPublished()], 'latest' => [$l->label(), $l->isPublished()]], JSON_PRETTY_PRINT)); echo file_get_contents($extra[0]), "\n";
