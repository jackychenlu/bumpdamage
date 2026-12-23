extends RigidBody3D

@export var glass: Material


func _ready() -> void:
	var own_glass := glass.duplicate(true)
	print(own_glass, get_rpc_config())
	$Trail.draw.connect(_draw_trail)


func _draw_trail() -> void:
	$Trail.draw_line(Vector2.ZERO, Vector2(0, 40), Color.SKY_BLUE, 2.0, true)
