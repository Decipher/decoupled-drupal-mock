<?php

/**
 * @file
 * Draws the pictures that take the place of Open Social's own.
 *
 * Run with: php pictures.php <picture> [<picture> ...]
 *
 * The photographs of its demo and its front page name no author and no licence,
 * in the files or beside them, so they can't be published again. Each is drawn over at its own size,
 * under its own name, before the demo reads it. A drawing shows what the demo
 * says its photograph does, as the text for it stays Open Social's.
 */

$files = array_slice($argv, 1);
if (!$files) {
  fwrite(STDERR, "Name the pictures to draw over.\n");
  exit(1);
}

/**
 * A canvas in the picture's own coordinates, drawn at twice the size.
 */
final class Canvas {

  /**
   * Drawn at this many times the size, so the edges come out smooth.
   */
  private const SCALE = 2;

  /**
   * The image being drawn.
   */
  private \GdImage $image;

  public function __construct(public readonly int $width, public readonly int $height, string $colour) {
    $this->image = imagecreatetruecolor($width * self::SCALE, $height * self::SCALE);
    imagefill($this->image, 0, 0, $this->colour($colour));
  }

  /**
   * A colour, from its six hexadecimal digits.
   */
  private function colour(string $hex): int {
    return (int) imagecolorallocate($this->image, ...array_map(hexdec(...), str_split($hex, 2)));
  }

  /**
   * A length or a position, on the larger canvas.
   */
  private static function at(float $value): int {
    return (int) round($value * self::SCALE);
  }

  /**
   * An ellipse by its centre.
   */
  public function ellipse(float $x, float $y, float $width, float $height, string $colour): void {
    imagefilledellipse($this->image, self::at($x), self::at($y), self::at($width), self::at($height), $this->colour($colour));
  }

  /**
   * A rectangle by its top left corner.
   */
  public function box(float $x, float $y, float $width, float $height, string $colour): void {
    imagefilledrectangle($this->image, self::at($x), self::at($y), self::at($x + $width), self::at($y + $height), $this->colour($colour));
  }

  /**
   * A shape by its corners, as x and y in turn.
   */
  public function shape(array $corners, string $colour): void {
    imagefilledpolygon($this->image, array_map(self::at(...), $corners), $this->colour($colour));
  }

  /**
   * A line.
   */
  public function line(float $x, float $y, float $to_x, float $to_y, float $thickness, string $colour): void {
    imagesetthickness($this->image, self::at($thickness));
    imageline($this->image, self::at($x), self::at($y), self::at($to_x), self::at($to_y), $this->colour($colour));
  }

  /**
   * An arc, in degrees clockwise from the right.
   */
  public function arc(float $x, float $y, float $width, float $height, int $from, int $to, float $thickness, string $colour): void {
    // GD draws a thick arc with gaps, so it is drawn as many thin ones.
    imagesetthickness($this->image, 1);
    for ($inset = 0; $inset < self::at($thickness); $inset++) {
      imagearc($this->image, self::at($x), self::at($y), self::at($width) - $inset, self::at($height) - $inset, $from, $to, $this->colour($colour));
      imagearc($this->image, self::at($x), self::at($y), self::at($width) - $inset, self::at($height) - $inset - 1, $from, $to, $this->colour($colour));
    }
  }

  /**
   * Writes the picture at its own size.
   */
  public function save(string $file): void {
    $small = imagecreatetruecolor($this->width, $this->height);
    imagecopyresampled($small, $this->image, 0, 0, 0, 0, $this->width, $this->height, imagesx($this->image), imagesy($this->image));
    if (!imagejpeg($small, $file, 82)) {
      throw new \RuntimeException("$file was not drawn.");
    }
  }

}

/**
 * Someone's portrait: a head and shoulders on a plain ground.
 */
function portrait(Canvas $c, array $who): void {
  [$ground, $skin, $hair, $shirt, $style, $glasses, $beard] = $who;
  $c->ellipse(250, 250, 470, 470, $ground[1]);
  // The hair that falls behind the shoulders.
  if ($style === 'long') {
    $c->ellipse(250, 235, 250, 280, $hair);
    $c->box(125, 235, 250, 150, $hair);
  }
  // The shoulders, the neck and its shadow.
  $c->ellipse(250, 520, 380, 270, $shirt);
  $c->box(212, 310, 76, 90, $skin[0]);
  $c->ellipse(250, 395, 76, 50, $skin[0]);
  $c->ellipse(250, 328, 90, 50, $skin[1]);
  // The ears and the face.
  $c->ellipse(156, 235, 34, 50, $skin[1]);
  $c->ellipse(344, 235, 34, 50, $skin[1]);
  $c->ellipse(250, 225, 186, 230, $skin[0]);
  if ($beard) {
    $c->ellipse(250, 290, 150, 110, $hair);
    $c->ellipse(250, 255, 164, 100, $skin[0]);
  }
  // The hair on top, over a forehead cut back out of it.
  if ($style !== 'bald') {
    $c->ellipse(250, 155, 204, $style === 'short' ? 120 : 140, $hair);
    $c->ellipse($style === 'side' ? 262 : 250, $style === 'short' ? 200 : 210, 168, 100, $skin[0]);
  }
  if ($style === 'bun') {
    $c->ellipse(250, 78, 80, 70, $hair);
  }
  // The eyes, the brows, the nose and the mouth.
  foreach ([210, 290] as $x) {
    $c->ellipse($x, 226, 30, 18, 'ffffff');
    $c->ellipse($x, 226, 15, 16, '2b2b33');
    $c->arc($x, 212, 46, 22, 200, 340, 4, $style === 'bald' ? '5a4a42' : $hair);
  }
  $c->arc(250, 250, 24, 26, 20, 160, 3, $skin[1]);
  $c->arc(250, 272, 70, 46, 20, 160, 5, 'a8443f');
  if ($glasses) {
    $c->arc(210, 228, 58, 50, 0, 360, 4, '2b2b33');
    $c->arc(290, 228, 58, 50, 0, 360, 4, '2b2b33');
    $c->line(238, 226, 262, 226, 4, '2b2b33');
  }
}

/**
 * People around a table, seen from the side.
 */
function people(Canvas $c, float $table, array $colours): void {
  $w = $c->width;
  $u = $c->height / 10;
  $skins = ['f1c7a5', '8d5a3b', 'd9a07a', '5f3c28', 'e8b48f'];
  $count = count($colours);
  foreach ($colours as $index => $colour) {
    $x = $w * ($index + 1) / ($count + 1);
    $c->ellipse($x, $table - 0.2 * $u, 3 * $u, 4.4 * $u, $colour);
    $c->ellipse($x, $table - 3.4 * $u, 1.7 * $u, 2 * $u, $skins[$index % 5]);
    $c->arc($x, $table - 3.6 * $u, 1.8 * $u, 2 * $u, 180, 360, 0.35 * $u, ['3a2a22', '1f1b1b', '7a4a26'][$index % 3]);
  }
  $c->box($w * 0.06, $table, $w * 0.88, 0.7 * $u, '9c6b43');
  $c->box($w * 0.12, $table + 0.7 * $u, 0.4 * $u, 10 * $u, '7d5434');
  $c->box($w * 0.86, $table + 0.7 * $u, 0.4 * $u, 10 * $u, '7d5434');
}

/**
 * Paper, a pen and a cup on a desk seen from above.
 */
function desk(Canvas $c): void {
  for ($y = 2; $y < 10; $y += 2) {
    $c->box(0, $y * $c->height / 10, $c->width, $c->height / 200, 'b98d63');
  }
  // A picture that isn't as wide holds the same things, drawn smaller.
  $u = min($c->height / 10, $c->width / 20);
  $x = $c->width / 2;
  $c->shape([$x + 4 * $u, 2 * $u, $x + 8 * $u, 2.6 * $u, $x + 7.2 * $u, 8 * $u, $x + 3.2 * $u, 7.4 * $u], 'ffffff');
  for ($row = 0; $row < 6; $row++) {
    $c->line($x + (4.2 - $row * 0.12) * $u, (3 + $row * 0.7) * $u, $x + (7.2 - $row * 0.12) * $u, (3.45 + $row * 0.7) * $u, 0.08 * $u, 'b8c4d0');
  }
  $c->line($x + 8.6 * $u, 3 * $u, $x + 8 * $u, 7 * $u, 0.25 * $u, '2f4858');
  $c->ellipse($x - 7.4 * $u, 3 * $u, 3 * $u, 3 * $u, 'ffffff');
  $c->ellipse($x - 7.4 * $u, 3 * $u, 2.3 * $u, 2.3 * $u, '5b3a26');
}

/**
 * Shelves of books.
 */
function books(Canvas $c, int $shelves): void {
  $spines = ['b5483a', '2f6f73', 'd9a441', '44546a', '7b5ea7', 'c97b63', '6a8f4e'];
  $height = $c->height / $shelves;
  $next = 0;
  for ($shelf = 0; $shelf < $shelves; $shelf++) {
    $x = 0.0;
    while ($x < $c->width) {
      $width = $height * (0.12 + 0.05 * ($next * 7 % 4));
      $tall = $height * (0.62 + 0.06 * ($next * 5 % 5));
      $c->box($x, ($shelf + 0.9) * $height - $tall, $width - 2, $tall, $spines[$next % 7]);
      $c->box($x, ($shelf + 0.9) * $height - $tall * 0.75, $width - 2, $height * 0.03, 'f4e9d8');
      $x += $width;
      $next++;
    }
    $c->box(0, ($shelf + 0.9) * $height, $c->width, $height * 0.1, '6b4629');
  }
}

/**
 * A crowd with its hands up.
 */
function crowd(Canvas $c, string $colour): void {
  $u = $c->height / 10;
  for ($row = 0; $row < 2; $row++) {
    for ($x = $row * $u, $n = 0; $x < $c->width + $u; $x += 2 * $u, $n++) {
      $y = (7 + $row * 1.6) * $u - ($n % 3) * 0.4 * $u;
      $c->ellipse($x, $y, 1.3 * $u, 1.5 * $u, $colour);
      $c->ellipse($x, $y + 2.6 * $u, 2.1 * $u, 4 * $u, $colour);
      if ($n % 2) {
        $c->line($x - 0.7 * $u, $y + 1.4 * $u, $x - 1.1 * $u, $y - 1.6 * $u, 0.4 * $u, $colour);
        $c->line($x + 0.7 * $u, $y + 1.4 * $u, $x + 1.2 * $u, $y - 1.4 * $u, 0.4 * $u, $colour);
      }
    }
  }
}

$light = ['f4c9a8', 'dfa884'];
$tan = ['d9a07a', 'bf8460'];
$dark = ['8d5a3b', '70452c'];
$people = [
  'alisonhendrix' => [['f6d7b0', 'f0c48c'], $light, 'b5532a', '3f7d6b', 'long', FALSE, FALSE],
  'benflorez' => [['cfe3ee', 'b3d2e3'], $tan, '2a211d', 'f7f7f7', 'short', FALSE, FALSE],
  'chrishall' => [['dcdce6', 'c2c2d2'], $light, '6b4a2f', '39455c', 'side', FALSE, FALSE],
  'extra female _1' => [['e6e0c8', 'd6cda6'], $light, 'd9b45a', '7e9aa8', 'long', TRUE, FALSE],
  'extra male _1' => [['bcd8ea', '9cc4de'], $dark, '1c1716', 'f2f2f2', 'short', FALSE, TRUE],
  'extramale3' => [['f0d0d0', 'e4b4b4'], $tan, '3a3a3a', '55606b', 'short', FALSE, FALSE],
  'frankanderson' => [['d6e4e0', 'bcd2cc'], $light, 'c9c9c9', '46607a', 'bald', FALSE, FALSE],
  'jannamiesner' => [['e4d8ea', 'd0bcdc'], $light, 'a67c45', 'fbf3f3', 'long', FALSE, FALSE],
  'michelleclark' => [['f3d2d8', 'e8b2bc'], $tan, '241d22', 'c0392b', 'bun', TRUE, FALSE],
  'paulharris' => [['f7dfa0', 'f0cc6c'], $dark, '8a8a8a', 'ffffff', 'short', FALSE, TRUE],
  'petershaw' => [['c4c8ee', 'a4aae0'], $light, '6e6e76', '22305c', 'side', TRUE, FALSE],
  'robertandrews' => [['f6cfa6', 'eeb274'], $tan, '4a3020', '8c4a2f', 'side', FALSE, TRUE],
  'susanwilliams' => [['d2e6d4', 'b4d4b8'], $tan, '1f1a1d', '6b4d8a', 'long', FALSE, FALSE],
  'thomaswolf' => [['dedad2', 'c8c2b4'], $light, '8f8372', '2e2e36', 'bald', TRUE, FALSE],
];

$scenes = [
  // Two people jogging on a bridge.
  '01' => ['cfe6f2', function (Canvas $c, float $u): void {
    $c->box(0, 7.4 * $u, $c->width, 3 * $u, '9a7350');
    foreach ([6, 17] as $x) {
      $c->box($x * $u, 0.8 * $u, 1.2 * $u, 6.6 * $u, '7e8a96');
      for ($n = -5; $n <= 5; $n++) {
        $c->line(($x + 0.6) * $u, 1 * $u, ($x + 0.6 + $n * 1.1) * $u, 7.4 * $u, 0.06 * $u, '5f6b77');
      }
    }
    foreach ([[10.5, 'd9534f'], [13, '2f6f73']] as [$x, $shirt]) {
      $c->ellipse($x * $u, 4 * $u, 0.9 * $u, 1 * $u, 'd9a07a');
      $c->line($x * $u, 4.7 * $u, ($x - 0.2) * $u, 6.4 * $u, 0.9 * $u, $shirt);
      $c->line(($x - 0.2) * $u, 6.4 * $u, ($x + 0.7) * $u, 8.4 * $u, 0.35 * $u, '2b2b33');
      $c->line(($x - 0.2) * $u, 6.4 * $u, ($x - 1) * $u, 8.2 * $u, 0.35 * $u, '2b2b33');
      $c->line($x * $u, 5 * $u, ($x + 0.9) * $u, 5.7 * $u, 0.3 * $u, 'd9a07a');
    }
  },
  ],
  // A man thinking in front of a wall with stickers.
  '02' => ['e9e4da', function (Canvas $c, float $u): void {
    foreach (['f6d55c', 'ed553b', '3caea3', '20639b'] as $n => $colour) {
      for ($x = 0; $x < 7; $x++) {
        $c->box((1 + $x * 3.2 + ($n % 2) * 0.8) * $u, (0.6 + $n * 2.2) * $u, 1.7 * $u, 1.6 * $u, $colour);
      }
    }
    $c->ellipse($c->width / 2, 10.4 * $u, 7 * $u, 6 * $u, '44546a');
    $c->ellipse($c->width / 2, 5.6 * $u, 2.8 * $u, 3.6 * $u, '3a2a22');
  },
  ],
  // A child who learns how to write.
  '03' => ['f3e3c3', function (Canvas $c, float $u): void {
    $c->shape([4 * $u, 3 * $u, 19 * $u, 2 * $u, 20 * $u, 10 * $u, 3 * $u, 10 * $u], 'ffffff');
    for ($n = 0; $n < 4; $n++) {
      $c->line(4.6 * $u, (4.4 + $n * 1.4) * $u, 18.6 * $u, (3.7 + $n * 1.4) * $u, 0.06 * $u, '9ec1d9');
      for ($x = 0; $x < 5 - $n; $x++) {
        $c->arc((5.6 + $x * 1.4) * $u, (4 + $n * 1.4 - $x * 0.07) * $u, 0.8 * $u, 0.8 * $u, 40, 330, 0.12 * $u, '44546a');
      }
    }
    $c->line(12.6 * $u, 6.4 * $u, 16 * $u, 1.6 * $u, 0.5 * $u, 'e0a030');
    $c->ellipse(15.4 * $u, 5.4 * $u, 3.6 * $u, 2.8 * $u, 'f1c7a5');
    $c->line(16 * $u, 5.6 * $u, 22.7 * $u, 9 * $u, 2.2 * $u, '3caea3');
  },
  ],
  // A laptop on a desk.
  '04' => ['d8b48a', function (Canvas $c, float $u): void {
    desk($c);
    $x = $c->width / 2;
    $c->shape([$x - 4 * $u, 1.6 * $u, $x + 2.6 * $u, 1.6 * $u, $x + 2.6 * $u, 6 * $u, $x - 4 * $u, 6 * $u], '3b4654');
    $c->box($x - 3.7 * $u, 1.9 * $u, 6 * $u, 3.8 * $u, '9fd0e0');
    $c->shape([$x - 4 * $u, 6 * $u, $x + 2.6 * $u, 6 * $u, $x + 3.4 * $u, 8.8 * $u, $x - 4.8 * $u, 8.8 * $u], 'c9ced6');
  },
  ],
  // A brick building.
  '05' => ['bfe0ee', function (Canvas $c, float $u): void {
    $c->box(0, 8.6 * $u, $c->width, 2 * $u, '86a85c');
    $c->box(5 * $u, 2.4 * $u, 13 * $u, 6.4 * $u, 'a9523c');
    for ($row = 0; $row < 12; $row++) {
      $c->box(5 * $u, (2.4 + $row * 0.53) * $u, 13 * $u, 0.05 * $u, '8c402d');
    }
    $c->shape([4.4 * $u, 2.4 * $u, 11.5 * $u, 0.3 * $u, 18.6 * $u, 2.4 * $u], '5a4a48');
    for ($n = 0; $n < 6; $n++) {
      $c->box((5.8 + $n * 2.05) * $u, 3.3 * $u, 1.1 * $u, 1.7 * $u, 'f4e9c8');
      if ($n !== 3 && $n !== 2) {
        $c->box((5.8 + $n * 2.05) * $u, 6 * $u, 1.1 * $u, 1.7 * $u, 'f4e9c8');
      }
    }
    $c->box(10.4 * $u, 6 * $u, 2 * $u, 2.7 * $u, '4a3428');
    foreach ([2, 20.6] as $x) {
      $c->box(($x - 0.2) * $u, 6 * $u, 0.5 * $u, 2.8 * $u, '6b4629');
      $c->ellipse($x * $u, 4.6 * $u, 3.4 * $u, 4.4 * $u, 'd98e32');
    }
  },
  ],
  // People writing at the table.
  '06' => ['e2ebe4', function (Canvas $c, float $u): void {
    people($c, 6.6 * $u, ['3caea3', 'ed553b', '20639b']);
    foreach ([5.7, 11.4, 17] as $x) {
      $c->shape([($x - 1.2) * $u, 6.6 * $u, ($x + 1.2) * $u, 6.6 * $u, ($x + 1) * $u, 6.2 * $u, ($x - 1) * $u, 6.2 * $u], 'ffffff');
    }
  },
  ],
  // A man making a coffee.
  '07' => ['ead9c6', function (Canvas $c, float $u): void {
    $c->ellipse(9 * $u, 7.6 * $u, 5 * $u, 7 * $u, '44546a');
    $c->ellipse(9 * $u, 2.8 * $u, 2.2 * $u, 2.7 * $u, 'd9a07a');
    $c->arc(9 * $u, 2.5 * $u, 2.3 * $u, 2.7 * $u, 180, 360, 0.5 * $u, '3a2a22');
    $c->box(0, 8.2 * $u, $c->width, 2 * $u, '8a5a3a');
    $c->box(14 * $u, 3.6 * $u, 4.6 * $u, 4.6 * $u, '5f6b77');
    $c->box(14.6 * $u, 5.6 * $u, 3.4 * $u, 2.6 * $u, '2b2b33');
    $c->box(15.6 * $u, 7 * $u, 1.4 * $u, 1.2 * $u, 'ffffff');
    $c->line(10.6 * $u, 5.6 * $u, 14.4 * $u, 6.4 * $u, 0.8 * $u, 'd9a07a');
  },
  ],
  // People in a meeting.
  '08' => ['f1e2d0', fn (Canvas $c, float $u) => people($c, 7 * $u, ['b5483a', '44546a', 'd9a441', '6a8f4e'])],
  // A lot of books.
  '09' => ['3d2b20', fn (Canvas $c) => books($c, 3)],
  // Sparklers.
  '10' => ['1d2740', function (Canvas $c, float $u): void {
    foreach ([[8, 4], [14.5, 3.4]] as [$x, $y]) {
      $c->line($x * $u, $y * $u, ($x + 0.4) * $u, 10 * $u, 0.12 * $u, '9a9aa6');
      for ($n = 0; $n < 24; $n++) {
        $reach = 1.6 + 0.35 * ($n * 5 % 4);
        $c->line($x * $u, $y * $u, ($x + cos($n * M_PI / 12) * $reach) * $u, ($y + sin($n * M_PI / 12) * $reach) * $u, 0.07 * $u, $n % 2 ? 'ffd873' : 'ff9d3c');
      }
      $c->ellipse($x * $u, $y * $u, 0.9 * $u, 0.9 * $u, 'fff6d8');
    }
  },
  ],
  // People partying.
  '11' => ['3a1f5c', function (Canvas $c, float $u): void {
    foreach (['e84393', 'fdcb6e', '00cec9'] as $n => $colour) {
      $c->shape([(5 + $n * 6) * $u, 0, (2 + $n * 6) * $u, 8 * $u, (6 + $n * 7) * $u, 8 * $u], $colour);
    }
    crowd($c, '1a1030');
  },
  ],
  // An old typewriter.
  '12' => ['d9cfc0', function (Canvas $c, float $u): void {
    $c->box(4.6 * $u, 0.8 * $u, 5.8 * $u, 3.6 * $u, 'ffffff');
    $c->box(2.6 * $u, 3.6 * $u, 9.8 * $u, 1 * $u, '2b2b33');
    $c->shape([3.4 * $u, 4.6 * $u, 11.6 * $u, 4.6 * $u, 13 * $u, 9 * $u, 2 * $u, 9 * $u], '2f6f73');
    for ($row = 0; $row < 4; $row++) {
      for ($key = 0; $key < 9; $key++) {
        $c->ellipse((3.7 - $row * 0.2 + $key * (0.95 + $row * 0.05)) * $u, (5.4 + $row * 0.85) * $u, 0.62 * $u, 0.62 * $u, 'f4e9d8');
      }
    }
  },
  ],
  // Rows of seats in front of an audience.
  '13' => ['5a4a48', function (Canvas $c, float $u): void {
    crowd($c, '2b2b33');
    for ($row = 0; $row < 2; $row++) {
      for ($x = -$row * $u; $x < $c->width; $x += 2.4 * $u) {
        $c->ellipse($x + 1.2 * $u, (7.4 + $row * 1.8) * $u, 2.2 * $u, 2.4 * $u, $row ? 'd63031' : 'a82727');
        $c->box($x + 0.1 * $u, (7.4 + $row * 1.8) * $u, 2.2 * $u, 3 * $u, $row ? 'd63031' : 'a82727');
      }
    }
  },
  ],
  // A daisy in a field.
  '14' => ['f4e58a', function (Canvas $c, float $u): void {
    $c->ellipse($c->width / 2, 11 * $u, 26 * $u, 9 * $u, '6a9a3c');
    $c->line(9 * $u, 5 * $u, 9.2 * $u, 9.6 * $u, 0.25 * $u, '3f6b24');
    for ($n = 0; $n < 12; $n++) {
      $c->ellipse((9 + cos($n * M_PI / 6) * 1.1) * $u, (4.6 + sin($n * M_PI / 6) * 1.1) * $u, 1 * $u, 1 * $u, 'ffffff');
    }
    $c->ellipse(9 * $u, 4.6 * $u, 1.4 * $u, 1.4 * $u, 'f0b429');
  },
  ],
  // An organised desk.
  '15' => ['cba57a', fn (Canvas $c) => desk($c)],
  // People at sunset.
  '16' => ['f08a4b', function (Canvas $c, float $u): void {
    $c->box(0, 0, $c->width, 3 * $u, 'e2654a');
    $c->ellipse(10 * $u, 6 * $u, 4 * $u, 4 * $u, 'ffd873');
    $c->box(0, 7.8 * $u, $c->width, 3 * $u, '2a1a2e');
    crowd($c, '2a1a2e');
  },
  ],
  // People discussing at the table.
  '17' => ['cfa28a', fn (Canvas $c, float $u) => people($c, 6.8 * $u, ['2f4858', 'f6d55c'])],
  // Radios on shelves.
  '18' => ['e8d6b8', function (Canvas $c, float $u): void {
    for ($n = 0; $n < 6; $n++) {
      $x = (0.8 + ($n % 3) * 4.8) * $u;
      $y = (1.4 + intdiv($n, 3) * 4.6) * $u;
      $c->box($x, $y, 3.8 * $u, 2.6 * $u, ['a9523c', '2f6f73', '8a5a3a'][$n % 3]);
      $c->ellipse($x + 1.2 * $u, $y + 1.3 * $u, 1.7 * $u, 1.7 * $u, 'f4e9d8');
      $c->box($x + 2.3 * $u, $y + 0.5 * $u, 1.1 * $u, 0.6 * $u, 'f4e9c8');
      $c->box(0, $y + 2.6 * $u, $c->width, 0.4 * $u, '7d5434');
    }
  },
  ],
  // People discussing and writing at the table.
  '19' => ['dfe6ee', fn (Canvas $c, float $u) => people($c, 6.4 * $u, ['7b5ea7', '3f7d6b', 'c97b63'])],
  // A calculator and a pen on a sheet.
  '20' => ['e4e8ec', function (Canvas $c, float $u): void {
    $c->shape([2 * $u, 1 * $u, 20 * $u, 0.4 * $u, 21 * $u, 9.6 * $u, 3 * $u, 9.8 * $u], 'ffffff');
    for ($row = 0; $row < 7; $row++) {
      $c->line(12 * $u, (2 + $row) * $u, 18.6 * $u, (1.8 + $row) * $u, 0.1 * $u, 'b8c4d0');
    }
    $c->box(4 * $u, 1.6 * $u, 5.4 * $u, 7.4 * $u, '2b2b33');
    $c->box(4.5 * $u, 2.1 * $u, 4.4 * $u, 1.3 * $u, 'b9d6b0');
    for ($n = 0; $n < 16; $n++) {
      $c->box((4.5 + ($n % 4) * 1.13) * $u, (3.9 + intdiv($n, 4) * 1.2) * $u, 0.9 * $u, 0.9 * $u, $n % 4 === 3 ? 'e0a030' : 'd8dce2');
    }
    $c->line(11 * $u, 8.6 * $u, 17 * $u, 5 * $u, 0.35 * $u, '20639b');
  },
  ],
  // A library.
  '21' => ['2f241d', fn (Canvas $c) => books($c, 4)],
  // A meeting room with a wide window.
  '22' => ['d5dbd3', function (Canvas $c, float $u): void {
    $c->box(1 * $u, 1 * $u, 18 * $u, 4.6 * $u, 'a9d3e6');
    foreach ([5.4, 10, 14.6] as $x) {
      $c->box($x * $u, 1 * $u, 0.2 * $u, 4.6 * $u, 'ffffff');
    }
    $c->ellipse(10 * $u, 8 * $u, 14 * $u, 2.4 * $u, '7d5434');
    foreach ([4.5, 8, 11.6, 15.2] as $x) {
      $c->box(($x - 0.8) * $u, 5 * $u, 1.8 * $u, 2 * $u, '6a8f4e');
    }
  },
  ],
  // A boat on a lake between mountains.
  '23' => ['cfe3ee', function (Canvas $c, float $u): void {
    $c->shape([0, 6 * $u, 4 * $u, 1.4 * $u, 9 * $u, 6 * $u], '7e8a96');
    $c->shape([10 * $u, 6 * $u, 16 * $u, 0.8 * $u, 22 * $u, 6 * $u], '8f9ba7');
    $c->shape([5 * $u, 6 * $u, 10 * $u, 3 * $u, 15 * $u, 6 * $u], '5f7f6b');
    $c->box(0, 6 * $u, $c->width, 5 * $u, '3f8f8a');
    $c->shape([6 * $u, 10 * $u, 10 * $u, 7 * $u, 14 * $u, 10 * $u], 'b9793f');
    $c->shape([7.6 * $u, 10 * $u, 10 * $u, 8 * $u, 12.4 * $u, 10 * $u], '8a5a3a');
  },
  ],
  // People by a river, across from a city. It is the front page's.
  'homepage-block' => ['f8c98a', function (Canvas $c, float $u): void {
    $c->ellipse(6.6 * $u, 3 * $u, 3.4 * $u, 3.4 * $u, 'fff1c4');
    foreach ([4.6, 3.2, 5.4, 2.4, 4.2, 3, 5.6, 3.6, 1.8, 4.4, 2.8, 5, 3.4] as $n => $top) {
      $c->box($n * 1.95 * $u, $top * $u, 1.6 * $u, (6.4 - $top) * $u, ['b9785a', 'a3664f', 'c78a66'][$n % 3]);
    }
    $c->box(0, 6.2 * $u, $c->width, 1.6 * $u, '7fb0b8');
    $c->box(0, 7.6 * $u, $c->width, 3 * $u, '7f9f4a');
    foreach ([[4, '44546a', 'f1c7a5', '3a2a22'], [8, 'b5483a', '8d5a3b', '1f1b1b'], [13, 'f4e9d8', 'd9a07a', '7a4a26']] as [$x, $shirt, $skin, $hair]) {
      $c->ellipse($x * $u, 9.6 * $u, 2.6 * $u, 4 * $u, $shirt);
      $c->ellipse($x * $u, 6.8 * $u, 1.5 * $u, 1.8 * $u, $skin);
      $c->arc($x * $u, 6.6 * $u, 1.6 * $u, 1.8 * $u, 180, 360, 0.35 * $u, $hair);
    }
  },
  ],
  // Someone at a stall of second-hand books.
  '24' => ['c9c2b4', function (Canvas $c, float $u): void {
    books($c, 2);
    $c->ellipse(10 * $u, 8.6 * $u, 5 * $u, 9 * $u, '55606b');
    $c->ellipse(10 * $u, 3 * $u, 2.4 * $u, 2.8 * $u, 'e8b48f');
    $c->arc(10 * $u, 2.7 * $u, 2.6 * $u, 3 * $u, 170, 370, 0.5 * $u, '7a4a26');
  },
  ],
];

$drawn = 0;
foreach ($files as $file) {
  $name = pathinfo($file, PATHINFO_FILENAME);
  [$width, $height] = getimagesize($file) ?: throw new \RuntimeException("$file is not a picture.");
  if (isset($people[$name])) {
    $canvas = new Canvas($width, $height, $people[$name][0][0]);
    portrait($canvas, $people[$name]);
  }
  elseif (isset($scenes[$name])) {
    [$ground, $draw] = $scenes[$name];
    $canvas = new Canvas($width, $height, $ground);
    $draw($canvas, $height / 10);
  }
  else {
    // A picture this script has no drawing for would be published as it is.
    throw new \RuntimeException("There is no drawing for $file.");
  }
  $canvas->save($file);
  $drawn++;
}
if ($drawn !== count($people) + count($scenes)) {
  throw new \RuntimeException("$drawn pictures were drawn, of " . count($people) + count($scenes) . '.');
}
echo "$drawn pictures drawn.\n";
