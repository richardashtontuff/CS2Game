public class Truck extends Car{
	
	private static double depreciate = 0.95;
	
	
	/**
	 * Default constructor. Initializes Truck
	 */
	public Truck() {
		super();
	}
	
	
	/**
	 * All parameter constructor. Allows user to choose name, miles, and condition.
	 * @param name
	 * @param miles
	 * @param condition
	 */
	public Truck(String name, int miles, int condition) {
		super(name, miles, condition);
		
		
	}
	
	
	/**
	 * Outputs the value of a non-condition 0 Truck based on it's formula. 
	 */
	public double getValue() {
		
		return super.getValue()*Math.pow(depreciate, (int)(super.getMiles()/10));
		
		
		
	}
	
	/**
	 * This method makes it so that it takes a vehicle input and "tows" it, setting the vehicles condition to 0. 
	 * @param vehicle
	 */
	public void tow(Vehicle vehicle) {
		
		if(vehicle != null && !(vehicle instanceof Truck)) {
			vehicle.setCondition(0);
			
			
			
			
		}
		
		
	}

	// getter for depreciate value.
	public static double getDepreciate() {
		return depreciate;
	}
	
	
	
	
}